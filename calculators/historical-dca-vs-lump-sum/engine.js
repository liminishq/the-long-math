/**
 * Historical DCA vs lump-sum calculator.
 *
 * Both strategies start with the same capital already available.
 * Lump sum invests it before the first monthly market return.
 * DCA deploys it over D beginning-of-month tranches and sweeps residual cash,
 * including accrued cash interest, on the final tranche.
 * There are no external contributions.
 *
 * CAD results convert each USD equity month into CAD with month-end FX,
 * keep undeployed cash in CAD, and apply CAD cash returns.
 * Inflation is an endpoint purchasing-power adjustment in beginning-window dollars.
 */

import {
  addMonths,
  cadConvertedMonthlyReturns,
  dollarCostAverageGrowth,
  HISTORICAL_RETURN_ZERO_TOLERANCE,
  loadMonthlyReturnSeries,
  monthToOrdinal,
  RECOMMENDED_CALCULATOR_EXPORTS,
} from "../../lib/historical-data.js";
import {
  linearPercentile,
  monthLevelMapFromExport,
  PERCENTILE_METHOD,
} from "../../lib/historical-buy-and-hold.js";

export const SLUG = "historical-dca-vs-lump-sum";

export const EQUITY_MARKETS = [
  {
    id: "ff-us-broad-market",
    exportId: RECOMMENDED_CALCULATOR_EXPORTS.usBroadMarketMonthly,
    default: true,
    nameEn: "Kenneth French US broad market",
    nameFr: "Marché américain élargi (Kenneth French)",
    sourceEn: "Kenneth French Data Library research portfolio with reinvested distributions. Not the S&P 500.",
    sourceFr: "Portefeuille de recherche de la bibliothèque Kenneth French, distributions réinvesties. Ce n'est pas le S&P 500.",
  },
  {
    id: "sp500-tr",
    exportId: RECOMMENDED_CALCULATOR_EXPORTS.sp500Monthly,
    default: false,
    nameEn: "S&P 500 Total Return Index",
    nameFr: "Indice de rendement total S&P 500",
    sourceEn: "S&P 500 total return with distributions reinvested. Coverage starts with the ingested total-return history, not in 1926.",
    sourceFr: "Rendement total du S&P 500, distributions réinvesties. La couverture commence avec l'historique de rendement total intégré, et non en 1926.",
  },
];

export const CASH_MODES = ["historical_tbill", "historical_corra", "zero", "assumed_annual"];

export const PERIOD_PRESETS = [
  { id: "all" },
  { id: "1950" },
  { id: "1970" },
  { id: "1990" },
  { id: "2000" },
  { id: "custom" },
];

export const DEPLOYMENT_PRESETS = [3, 6, 12, 18, 24, 36, 60];

export const SCENARIO_PRESETS = [
  { id: "1929-09", labelEn: "September 1929", labelFr: "Septembre 1929" },
  { id: "1987-10", labelEn: "October 1987", labelFr: "Octobre 1987" },
  { id: "2000-03", labelEn: "March 2000", labelFr: "Mars 2000" },
  { id: "2007-10", labelEn: "October 2007", labelFr: "Octobre 2007" },
  { id: "2020-03", labelEn: "March 2020", labelFr: "Mars 2020" },
];

export const LIMITS = Object.freeze({
  minDeploymentMonths: 1,
  maxDeploymentMonths: 60,
  maxHorizonMonths: 40 * 12,
  assumedAnnualMin: -0.5,
  assumedAnnualMax: 0.5,
});

export const DEFAULTS = Object.freeze({
  marketId: "ff-us-broad-market",
  currency: "USD",
  inflationAdjusted: false,
  initialCapital: 10000,
  deploymentMonths: 12,
  evaluationMode: "deployment_end",
  horizonMonths: 12,
  cashMode: "historical_tbill",
  assumedAnnualCashReturn: 0,
  periodPreset: "all",
  customStartMonth: null,
  customEndMonth: null,
  scenarioStartMonth: null,
});

export const CONVENTIONS = Object.freeze({
  deploymentTiming: "beginning",
  deploymentConvention: "sweep_final_balance",
  tieTolerance: HISTORICAL_RETURN_ZERO_TOLERANCE,
  tieToleranceMeaning: "absolute_unit_wealth_difference_relative_to_starting_capital",
  percentileMethod: PERCENTILE_METHOD,
  pairedAdvantage: "lump_sum_ending_wealth_minus_dca_ending_wealth",
  inflation: "nominal_then_endpoint_cpi_in_beginning_window_dollars",
  cadConversion: "monthly_unhedged_cad_per_usd_contiguous_window",
  lossDefinition: "ending_wealth_below_starting_capital",
});

const MARKET_BY_ID = new Map(EQUITY_MARKETS.map((row) => [row.id, row]));

const LOCALE_MONEY_PATTERNS = [
  /^\d+$/,
  /^\d{1,3}(,\d{3})+$/,
  /^\d+\.\d+$/,
  /^\d{1,3}(,\d{3})+\.\d+$/,
  /^\d{1,3}(\s\d{3})+$/,
  /^\d{1,3}(\s\d{3})*,\d+$/,
  /^\d+,\d+$/,
];

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function cleanMoneySpaces(raw) {
  return String(raw)
    .trim()
    .replace(/\$/g, "")
    .replace(/[\u00a0\u202f\u2009\u2007]/g, " ");
}

function normalizeMoneyString(raw) {
  let s = cleanMoneySpaces(raw);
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
    if (/^\d{1,3}(,\d{3})+$/.test(compact)) s = compact.replace(/,/g, "");
    else s = compact.replace(",", ".");
  } else {
    s = s.replace(/\s/g, "").replace(/,/g, "");
  }
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return NaN;
  const rounded = Math.round(n * 100 + Number.EPSILON) / 100;
  return rounded > 0 ? rounded : NaN;
}

export function isLocaleMoneyInput(raw) {
  if (raw == null) return false;
  const s = cleanMoneySpaces(raw);
  if (!s) return false;
  if (/[xXeE+-]/.test(s)) return false;
  if (!/^[\d\s.,]+$/.test(s)) return false;
  if (/\s/.test(s) && !/^\d{1,3}(\s\d{3})*(,\d+)?$/.test(s)) return false;
  if (!LOCALE_MONEY_PATTERNS.some((pattern) => pattern.test(s))) return false;
  return Number.isFinite(normalizeMoneyString(s));
}

export function parseLocaleMoney(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : NaN;
  if (raw == null) return NaN;
  if (!isLocaleMoneyInput(raw)) return NaN;
  return normalizeMoneyString(raw);
}

export function marketById(marketId) {
  return MARKET_BY_ID.get(marketId) || null;
}

export function monthlyRateFromEffectiveAnnual(annual) {
  if (!isFiniteNumber(annual) || annual <= -1) {
    throw new TypeError("effective annual cash return must be a finite number greater than -1");
  }
  return Math.expm1(Math.log1p(annual) / 12);
}

export function exportContentFingerprint(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (typeof payload.contentFingerprint === "string" && payload.contentFingerprint) {
    return payload.contentFingerprint;
  }
  const nested = payload.validation?.contentFingerprint;
  if (typeof nested === "string" && nested) return nested;
  return null;
}

function parseMonth(value) {
  if (value == null || value === "") return null;
  const text = String(value).trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return null;
  try {
    monthToOrdinal(text);
    return text;
  } catch {
    return null;
  }
}

function parseWholeMonth(value, min, max) {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function cashModeFromParam(value) {
  const key = String(value || "").toLowerCase();
  if (key === "tbill" || key === "historical_tbill") return "historical_tbill";
  if (key === "corra" || key === "historical_corra") return "historical_corra";
  if (key === "zero") return "zero";
  if (key === "assumed" || key === "assumed_annual") return "assumed_annual";
  return null;
}

export function cashModeToParam(mode) {
  if (mode === "historical_corra") return "corra";
  if (mode === "zero") return "zero";
  if (mode === "assumed_annual") return "assumed";
  return "tbill";
}

export function expectedCashExportId(inputs) {
  if (!inputs || inputs.deploymentMonths <= 1) return null;
  if (inputs.cashMode === "historical_corra") {
    return inputs.currency === "CAD" ? RECOMMENDED_CALCULATOR_EXPORTS.canadaCorraMonthlyCompounded : null;
  }
  if (inputs.cashMode === "historical_tbill") {
    return inputs.currency === "CAD"
      ? RECOMMENDED_CALCULATOR_EXPORTS.canadaLibra3mTbillMonthly
      : RECOMMENDED_CALCULATOR_EXPORTS.usRiskFreeMonthly;
  }
  return null;
}

export function requiredExportIds(inputs) {
  const market = marketById(inputs.marketId) || marketById(DEFAULTS.marketId);
  const ids = [market.exportId];
  if (inputs.currency === "CAD") ids.push(RECOMMENDED_CALCULATOR_EXPORTS.usdCadMonthEnd);
  if (inputs.inflationAdjusted) {
    ids.push(
      inputs.currency === "CAD"
        ? RECOMMENDED_CALCULATOR_EXPORTS.canadaCpiMonthlyIndex
        : RECOMMENDED_CALCULATOR_EXPORTS.usaCpiMonthlyIndex
    );
  }
  const cashId = expectedCashExportId(inputs);
  if (cashId) ids.push(cashId);
  return ids;
}

export function normalizeInputs(raw = {}) {
  const notices = [];
  const market = marketById(raw.marketId) || marketById(DEFAULTS.marketId);
  if (raw.marketId != null && raw.marketId !== "" && !marketById(raw.marketId)) {
    notices.push("invalid_market");
  }
  let currency = String(raw.currency || DEFAULTS.currency).toUpperCase();
  if (currency !== "USD" && currency !== "CAD") {
    notices.push("invalid_currency");
    currency = DEFAULTS.currency;
  }
  const inflationAdjusted = raw.inflationAdjusted === true || raw.inflation === "real" || raw.inflationAdjusted === "true";
  let initialCapital = DEFAULTS.initialCapital;
  if (raw.initialCapital != null && raw.initialCapital !== "") {
    const parsed = typeof raw.initialCapital === "number" ? raw.initialCapital : parseLocaleMoney(raw.initialCapital);
    if (!(parsed > 0)) notices.push("invalid_capital");
    else initialCapital = parsed;
  }
  let deploymentMonths = parseWholeMonth(raw.deploymentMonths, LIMITS.minDeploymentMonths, LIMITS.maxDeploymentMonths);
  if (deploymentMonths == null) {
    if (raw.deploymentMonths != null && raw.deploymentMonths !== "") notices.push("invalid_deployment");
    deploymentMonths = DEFAULTS.deploymentMonths;
  }
  let evaluationMode = raw.evaluationMode === "custom" || raw.eval === "custom" ? "custom" : "deployment_end";
  if (raw.evaluationMode != null && raw.evaluationMode !== "custom" && raw.evaluationMode !== "deployment_end" && raw.eval == null) {
    notices.push("invalid_evaluation_mode");
    evaluationMode = "deployment_end";
  }
  let horizonMonths = evaluationMode === "deployment_end"
    ? deploymentMonths
    : parseWholeMonth(raw.horizonMonths, 1, LIMITS.maxHorizonMonths);
  if (evaluationMode === "custom" && horizonMonths == null) {
    if (raw.horizonMonths != null && raw.horizonMonths !== "") notices.push("invalid_horizon");
    horizonMonths = deploymentMonths;
    evaluationMode = "deployment_end";
  }
  let cashMode = CASH_MODES.includes(raw.cashMode) ? raw.cashMode : cashModeFromParam(raw.cashMode) || DEFAULTS.cashMode;
  if (raw.cashMode != null && raw.cashMode !== "" && !CASH_MODES.includes(raw.cashMode) && !cashModeFromParam(raw.cashMode)) {
    notices.push("invalid_cash_mode");
    cashMode = DEFAULTS.cashMode;
  }
  if (currency === "USD" && cashMode === "historical_corra") {
    cashMode = "historical_tbill";
    notices.push("corra_unavailable_usd");
  }
  let assumedAnnualCashReturn = 0;
  if (cashMode === "assumed_annual" && raw.assumedAnnualCashReturn != null && raw.assumedAnnualCashReturn !== "") {
    const n = Number(raw.assumedAnnualCashReturn);
    if (!isFiniteNumber(n) || n < LIMITS.assumedAnnualMin || n > LIMITS.assumedAnnualMax) {
      notices.push("invalid_cash_rate");
    } else {
      assumedAnnualCashReturn = n;
    }
  }
  let periodPreset = PERIOD_PRESETS.some((row) => row.id === raw.periodPreset) ? raw.periodPreset : DEFAULTS.periodPreset;
  if (raw.periodPreset != null && raw.periodPreset !== "" && !PERIOD_PRESETS.some((row) => row.id === raw.periodPreset)) {
    notices.push("invalid_period");
    periodPreset = "all";
  }
  const customStartMonth = parseMonth(raw.customStartMonth);
  const customEndMonth = parseMonth(raw.customEndMonth);
  if (periodPreset === "custom") {
    if (!customStartMonth || !customEndMonth || monthToOrdinal(customStartMonth) > monthToOrdinal(customEndMonth)) {
      notices.push("invalid_date_range");
    }
  }
  const scenarioStartMonth = parseMonth(raw.scenarioStartMonth);
  const inputs = {
    marketId: market.id,
    currency,
    inflationAdjusted: Boolean(inflationAdjusted),
    initialCapital,
    deploymentMonths,
    evaluationMode,
    horizonMonths,
    cashMode,
    assumedAnnualCashReturn,
    periodPreset,
    customStartMonth: periodPreset === "custom" ? customStartMonth : null,
    customEndMonth: periodPreset === "custom" ? customEndMonth : null,
    scenarioStartMonth,
  };
  const blocking = notices.filter((code) =>
    ["invalid_capital", "invalid_date_range", "invalid_cash_rate", "horizon_shorter_than_deployment"].includes(code)
  );
  if (evaluationMode === "custom" && horizonMonths < deploymentMonths) {
    notices.push("horizon_shorter_than_deployment");
    blocking.push("horizon_shorter_than_deployment");
  }
  return { inputs, notices, ok: blocking.length === 0, error: blocking[0] || null };
}

export function serializeShareQuery(inputs) {
  const params = new URLSearchParams();
  params.set("market", inputs.marketId);
  params.set("currency", inputs.currency);
  params.set("inflation", inputs.inflationAdjusted ? "real" : "nominal");
  params.set("capital", String(Number(inputs.initialCapital.toFixed(2))));
  params.set("deployMonths", String(inputs.deploymentMonths));
  params.set("eval", inputs.evaluationMode === "custom" ? "custom" : "deployment");
  params.set("horizonMonths", String(inputs.horizonMonths));
  params.set("cash", cashModeToParam(inputs.cashMode));
  if (inputs.cashMode === "assumed_annual") {
    params.set("cashAnnualPct", String(Number((inputs.assumedAnnualCashReturn * 100).toFixed(8))));
  }
  params.set("period", inputs.periodPreset);
  if (inputs.periodPreset === "custom" && inputs.customStartMonth && inputs.customEndMonth) {
    params.set("start", inputs.customStartMonth);
    params.set("end", inputs.customEndMonth);
  }
  if (inputs.scenarioStartMonth) params.set("scenario", inputs.scenarioStartMonth);
  return params;
}

export function parseShareQuery(search) {
  const params = new URLSearchParams(String(search || "").replace(/^\?/, ""));
  const warnings = [];
  const raw = {
    marketId: params.get("market") || undefined,
    currency: params.get("currency") || undefined,
    inflationAdjusted: params.get("inflation") === "real",
    cashMode: cashModeFromParam(params.get("cash")) || undefined,
    periodPreset: params.get("period") || undefined,
    scenarioStartMonth: params.get("scenario") || undefined,
  };
  if (params.has("eval")) {
    const evalParam = params.get("eval");
    if (evalParam === "custom") raw.evaluationMode = "custom";
    else if (evalParam === "deployment") raw.evaluationMode = "deployment_end";
    else warnings.push("invalid_eval");
  }
  if (params.has("start")) {
    const month = parseMonth(params.get("start"));
    if (month) raw.customStartMonth = month;
    else warnings.push("invalid_start");
  }
  if (params.has("end")) {
    const month = parseMonth(params.get("end"));
    if (month) raw.customEndMonth = month;
    else warnings.push("invalid_end");
  }
  if (params.has("inflation") && params.get("inflation") !== "real" && params.get("inflation") !== "nominal") {
    warnings.push("invalid_inflation");
  }
  if (params.has("capital")) {
    const capital = parseLocaleMoney(params.get("capital"));
    if (!(capital > 0)) warnings.push("invalid_capital");
    else raw.initialCapital = capital;
  }
  if (params.has("deployMonths")) {
    const n = parseWholeMonth(params.get("deployMonths"), LIMITS.minDeploymentMonths, LIMITS.maxDeploymentMonths);
    if (n == null) warnings.push("invalid_deployment");
    else raw.deploymentMonths = n;
  }
  if (params.has("horizonMonths")) {
    const n = parseWholeMonth(params.get("horizonMonths"), 1, LIMITS.maxHorizonMonths);
    if (n == null) warnings.push("invalid_horizon");
    else raw.horizonMonths = n;
  }
  if (params.has("cash") && !cashModeFromParam(params.get("cash"))) warnings.push("invalid_cash_mode");
  if (params.has("market") && !marketById(params.get("market"))) warnings.push("invalid_market");
  if (params.has("currency")) {
    const cur = String(params.get("currency") || "").toUpperCase();
    if (cur !== "USD" && cur !== "CAD") warnings.push("invalid_currency");
  }
  if (params.has("cashAnnualPct")) {
    const pct = Number(String(params.get("cashAnnualPct")).replace(",", "."));
    const cashFromUrl = cashModeFromParam(params.get("cash"));
    const effectiveCash = cashFromUrl || (params.has("cash") ? null : DEFAULTS.cashMode);
    if (effectiveCash === "assumed_annual") {
      if (!isFiniteNumber(pct)) warnings.push("invalid_cash_rate");
      else raw.assumedAnnualCashReturn = pct / 100;
    } else if (isFiniteNumber(pct)) {
      warnings.push("ignored_cash_annual_pct");
    } else {
      warnings.push("invalid_cash_rate");
    }
  }
  if (params.has("period") && !PERIOD_PRESETS.some((row) => row.id === params.get("period"))) {
    warnings.push("invalid_period");
  }
  return { raw, warnings };
}

function periodBounds(inputs) {
  if (inputs.periodPreset === "all") return { start: null, end: null };
  if (inputs.periodPreset === "custom") {
    return { start: inputs.customStartMonth, end: inputs.customEndMonth };
  }
  return { start: `${inputs.periodPreset}-01`, end: null };
}

function returnMapFromPayload(payload) {
  const map = new Map();
  for (const row of payload?.data || []) {
    if (row && typeof row.month === "string" && isFiniteNumber(row.return)) map.set(row.month, row.return);
  }
  return map;
}

function isMissingCashError(error) {
  return error instanceof RangeError && /Missing cash return/.test(error.message);
}

function winnerOf(lumpUnit, dcaUnit) {
  const diff = lumpUnit - dcaUnit;
  if (Math.abs(diff) <= HISTORICAL_RETURN_ZERO_TOLERANCE) return "tie";
  return diff > 0 ? "lump" : "dca";
}

function isInvestmentLoss(unitWealth) {
  return unitWealth < 1 - HISTORICAL_RETURN_ZERO_TOLERANCE;
}

function mean(values) {
  if (!values.length) return null;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

function pickBy(rows, score, preferHigh) {
  let picked = null;
  let pickedScore = null;
  for (const row of rows) {
    const value = score(row);
    if (picked == null || (preferHigh ? value > pickedScore : value < pickedScore) || (value === pickedScore && row.startMonth < picked.startMonth)) {
      picked = row;
      pickedScore = value;
    }
  }
  return picked;
}

function wealthStat(unit, capital, interpolated, row) {
  return {
    endingValue: unit == null ? null : unit * capital,
    interpolated,
    startMonth: interpolated || !row ? null : row.startMonth,
    endMonth: interpolated || !row ? null : row.endMonth,
  };
}

export function summarizeWindows(windows, capital) {
  if (!(capital > 0)) throw new TypeError("capital must be positive");
  if (!windows.length) {
    return {
      emptySample: true,
      validWindowCount: 0,
      initialCapital: capital,
      lumpWins: null,
      dcaWins: null,
      ties: null,
      lumpWinFrequency: null,
      dcaWinFrequency: null,
      tieFrequency: null,
      lump: null,
      dca: null,
      paired: null,
      firstStartMonth: null,
      lastStartMonth: null,
      percentileMethod: PERCENTILE_METHOD,
      tieTolerance: HISTORICAL_RETURN_ZERO_TOLERANCE,
    };
  }
  let lumpWins = 0;
  let dcaWins = 0;
  let ties = 0;
  let lumpLosses = 0;
  let dcaLosses = 0;
  const lumpUnits = [];
  const dcaUnits = [];
  const pairedUnits = [];
  for (const row of windows) {
    lumpUnits.push(row.lumpUnit);
    dcaUnits.push(row.dcaUnit);
    pairedUnits.push(row.lumpUnit - row.dcaUnit);
    if (row.winner === "lump") lumpWins += 1;
    else if (row.winner === "dca") dcaWins += 1;
    else ties += 1;
    if (row.lumpLoss) lumpLosses += 1;
    if (row.dcaLoss) dcaLosses += 1;
  }
  const n = windows.length;
  const lumpSorted = lumpUnits.slice().sort((a, b) => a - b);
  const dcaSorted = dcaUnits.slice().sort((a, b) => a - b);
  const pairedSorted = pairedUnits.slice().sort((a, b) => a - b);
  const lumpBest = pickBy(windows, (row) => row.lumpUnit, true);
  const lumpWorst = pickBy(windows, (row) => row.lumpUnit, false);
  const dcaBest = pickBy(windows, (row) => row.dcaUnit, true);
  const dcaWorst = pickBy(windows, (row) => row.dcaUnit, false);
  const lumpWinRows = windows.filter((row) => row.winner === "lump");
  const dcaWinRows = windows.filter((row) => row.winner === "dca");
  const greatestLump = lumpWinRows.length ? pickBy(lumpWinRows, (row) => row.lumpUnit - row.dcaUnit, true) : null;
  const greatestDca = dcaWinRows.length ? pickBy(dcaWinRows, (row) => row.lumpUnit - row.dcaUnit, false) : null;
  const lumpBestWealth = wealthStat(lumpBest.lumpUnit, capital, false, lumpBest);
  const lumpWorstWealth = wealthStat(lumpWorst.lumpUnit, capital, false, lumpWorst);
  const dcaBestWealth = wealthStat(dcaBest.dcaUnit, capital, false, dcaBest);
  const dcaWorstWealth = wealthStat(dcaWorst.dcaUnit, capital, false, dcaWorst);
  const advantageOf = (row) => (row ? (row.lumpUnit - row.dcaUnit) * capital : null);
  return {
    emptySample: false,
    validWindowCount: n,
    initialCapital: capital,
    lumpWins,
    dcaWins,
    ties,
    lumpWinFrequency: lumpWins / n,
    dcaWinFrequency: dcaWins / n,
    tieFrequency: ties / n,
    lump: {
      best: lumpBestWealth,
      p90: wealthStat(linearPercentile(lumpSorted, 0.9), capital, true, null),
      p75: wealthStat(linearPercentile(lumpSorted, 0.75), capital, true, null),
      median: wealthStat(linearPercentile(lumpSorted, 0.5), capital, true, null),
      p25: wealthStat(linearPercentile(lumpSorted, 0.25), capital, true, null),
      p10: wealthStat(linearPercentile(lumpSorted, 0.1), capital, true, null),
      worst: lumpWorstWealth,
      mean: wealthStat(mean(lumpUnits), capital, true, null),
      lossCount: lumpLosses,
      lossFrequency: lumpLosses / n,
    },
    dca: {
      best: dcaBestWealth,
      p90: wealthStat(linearPercentile(dcaSorted, 0.9), capital, true, null),
      p75: wealthStat(linearPercentile(dcaSorted, 0.75), capital, true, null),
      median: wealthStat(linearPercentile(dcaSorted, 0.5), capital, true, null),
      p25: wealthStat(linearPercentile(dcaSorted, 0.25), capital, true, null),
      p10: wealthStat(linearPercentile(dcaSorted, 0.1), capital, true, null),
      worst: dcaWorstWealth,
      mean: wealthStat(mean(dcaUnits), capital, true, null),
      lossCount: dcaLosses,
      lossFrequency: dcaLosses / n,
    },
    paired: {
      median: linearPercentile(pairedSorted, 0.5) * capital,
      mean: mean(pairedUnits) * capital,
      greatestLumpAdvantage: greatestLump
        ? {
            advantage: advantageOf(greatestLump),
            startMonth: greatestLump.startMonth,
            endMonth: greatestLump.endMonth,
            deploymentEndMonth: greatestLump.deploymentEndMonth,
          }
        : null,
      greatestDcaAdvantage: greatestDca
        ? {
            advantage: advantageOf(greatestDca),
            startMonth: greatestDca.startMonth,
            endMonth: greatestDca.endMonth,
            deploymentEndMonth: greatestDca.deploymentEndMonth,
          }
        : null,
    },
    firstStartMonth: windows[0].startMonth,
    lastStartMonth: windows[windows.length - 1].startMonth,
    percentileMethod: PERCENTILE_METHOD,
    tieTolerance: HISTORICAL_RETURN_ZERO_TOLERANCE,
  };
}

function equitySeries(inputs, datasets) {
  const usd = loadMonthlyReturnSeries(datasets.equity);
  if (inputs.currency !== "CAD") return usd;
  if (!datasets.fx) return [];
  return cadConvertedMonthlyReturns(usd, datasets.fx);
}

function resolveCash(inputs, datasets) {
  if (inputs.cashMode === "assumed_annual") {
    return {
      kind: "scalar",
      value: monthlyRateFromEffectiveAnnual(inputs.assumedAnnualCashReturn),
      payload: null,
    };
  }
  if (inputs.cashMode === "zero" || inputs.deploymentMonths === 1) {
    return { kind: "scalar", value: 0, payload: inputs.deploymentMonths === 1 ? null : null };
  }
  const expected = expectedCashExportId(inputs);
  const payload = datasets.cash;
  if (!payload || payload.exportId !== expected) {
    return { error: "cash_dataset_mismatch", expected };
  }
  if (inputs.currency === "USD" && payload.exportId === RECOMMENDED_CALCULATOR_EXPORTS.canadaCorraMonthlyCompounded) {
    return { error: "cash_dataset_mismatch", expected };
  }
  if (inputs.currency === "CAD" && payload.exportId === RECOMMENDED_CALCULATOR_EXPORTS.usRiskFreeMonthly) {
    return { error: "cash_dataset_mismatch", expected };
  }
  return { kind: "map", map: returnMapFromPayload(payload), payload };
}

function cashArgument(slice, cash) {
  if (cash.kind === "scalar") return cash.value;
  return slice.map((row) => {
    if (!cash.map.has(row.month)) return null;
    return { month: row.month, return: cash.map.get(row.month) };
  });
}

function emptyReasons(diagnostics, inputs) {
  const reasons = [];
  if (diagnostics.contiguous < 1) reasons.push(inputs.currency === "CAD" ? "fx_or_market_coverage" : "market_coverage");
  else if (diagnostics.contiguous < inputs.horizonMonths) reasons.push("horizon_exceeds_history");
  if (diagnostics.excludedByPeriod > 0 && diagnostics.keptBeforeCashAndCpi === 0) reasons.push("date_range");
  if (diagnostics.excludedByCpi > 0) reasons.push("cpi_endpoints");
  if (diagnostics.excludedByCash > 0) reasons.push("cash_coverage");
  if (!reasons.length) reasons.push("no_complete_window");
  const recoveries = ["shorter_deployment", "shorter_horizon", "expand_dates"];
  if (inputs.cashMode === "historical_tbill" || inputs.cashMode === "historical_corra") recoveries.push("change_cash");
  return { reasons, recoveries };
}

function fingerprintBundle(datasets, inputs) {
  const market = marketById(inputs.marketId);
  const bundle = {
    marketDatasetId: datasets.equity?.exportId || market?.exportId || null,
    marketFingerprint: exportContentFingerprint(datasets.equity),
    cashDatasetId: expectedCashExportId(inputs),
    cashFingerprint: datasets.cash ? exportContentFingerprint(datasets.cash) : null,
    fxDatasetId: inputs.currency === "CAD" ? RECOMMENDED_CALCULATOR_EXPORTS.usdCadMonthEnd : null,
    fxFingerprint: datasets.fx ? exportContentFingerprint(datasets.fx) : null,
    cpiDatasetId: inputs.inflationAdjusted
      ? inputs.currency === "CAD"
        ? RECOMMENDED_CALCULATOR_EXPORTS.canadaCpiMonthlyIndex
        : RECOMMENDED_CALCULATOR_EXPORTS.usaCpiMonthlyIndex
      : null,
    cpiFingerprint: datasets.cpi ? exportContentFingerprint(datasets.cpi) : null,
  };
  for (const key of ["marketFingerprint", "cashFingerprint", "fxFingerprint", "cpiFingerprint"]) {
    const required = (key === "cashFingerprint" && bundle.cashDatasetId)
      || (key === "fxFingerprint" && bundle.fxDatasetId)
      || (key === "cpiFingerprint" && bundle.cpiDatasetId)
      || key === "marketFingerprint";
    if (required && !bundle[key]) bundle[key] = "unavailable";
  }
  return bundle;
}

export function computeDcaComparison(rawInputs, datasets = {}) {
  const normalized = rawInputs?.marketId && rawInputs.deploymentMonths && rawInputs.notices == null && rawInputs.horizonMonths
    ? { inputs: rawInputs, notices: rawInputs.notices || [], ok: true, error: null }
    : normalizeInputs(rawInputs);
  const inputs = normalized.inputs || rawInputs;
  if (normalized.ok === false) {
    return {
      ok: false,
      error: normalized.error,
      notices: normalized.notices,
      inputs,
      summary: summarizeWindows([], inputs.initialCapital || 1),
    };
  }
  if (inputs.evaluationMode === "custom" && inputs.horizonMonths < inputs.deploymentMonths) {
    return {
      ok: false,
      error: "horizon_shorter_than_deployment",
      notices: ["horizon_shorter_than_deployment"],
      inputs,
      summary: summarizeWindows([], inputs.initialCapital),
    };
  }
  if (inputs.cashMode === "assumed_annual") {
    if (inputs.assumedAnnualCashReturn < LIMITS.assumedAnnualMin || inputs.assumedAnnualCashReturn > LIMITS.assumedAnnualMax) {
      return { ok: false, error: "invalid_cash_rate", notices: ["invalid_cash_rate"], inputs, summary: summarizeWindows([], inputs.initialCapital) };
    }
  }
  if (!datasets.equity) {
    return { ok: false, error: "missing_dataset", notices: ["missing_equity"], inputs, summary: summarizeWindows([], inputs.initialCapital) };
  }
  if (inputs.currency === "CAD" && !datasets.fx) {
    return { ok: false, error: "missing_dataset", notices: ["missing_fx"], inputs, summary: summarizeWindows([], inputs.initialCapital) };
  }
  if (inputs.inflationAdjusted && !datasets.cpi) {
    return { ok: false, error: "missing_dataset", notices: ["missing_cpi"], inputs, summary: summarizeWindows([], inputs.initialCapital) };
  }
  const cash = resolveCash(inputs, datasets);
  if (cash.error) {
    return { ok: false, error: cash.error, notices: [cash.error], inputs, expectedCashDatasetId: cash.expected, summary: summarizeWindows([], inputs.initialCapital) };
  }
  const equity = equitySeries(inputs, datasets);
  const cpiMap = inputs.inflationAdjusted ? monthLevelMapFromExport(datasets.cpi, ["index", "value"]) : null;
  const bounds = periodBounds(inputs);
  const H = inputs.horizonMonths;
  const D = inputs.deploymentMonths;
  const n = equity.length;
  const ordinals = equity.map((row) => monthToOrdinal(row.month));
  const diagnostics = {
    contiguous: 0,
    excludedByPeriod: 0,
    excludedByCpi: 0,
    excludedByCash: 0,
    keptBeforeCashAndCpi: 0,
  };
  let run = 0;
  for (let i = 0; i < n; i += 1) {
    run = i === 0 || ordinals[i] === ordinals[i - 1] + 1 ? run + 1 : 1;
    if (run > diagnostics.contiguous) diagnostics.contiguous = run;
  }
  const windows = [];
  for (let i = 0; i + H <= n; i += 1) {
    if (ordinals[i + H - 1] !== ordinals[i] + H - 1) continue;
    const slice = equity.slice(i, i + H);
    const startMonth = slice[0].month;
    const endMonth = slice[H - 1].month;
    if (bounds.start && startMonth < bounds.start) {
      diagnostics.excludedByPeriod += 1;
      continue;
    }
    if (bounds.end && endMonth > bounds.end) {
      diagnostics.excludedByPeriod += 1;
      continue;
    }
    diagnostics.keptBeforeCashAndCpi += 1;
    let cpiRatio = 1;
    let beginningCpi = null;
    let endingCpi = null;
    if (inputs.inflationAdjusted) {
      const beginMonth = addMonths(startMonth, -1);
      beginningCpi = cpiMap.get(beginMonth);
      endingCpi = cpiMap.get(endMonth);
      if (!(beginningCpi > 0) || !(endingCpi > 0)) {
        diagnostics.excludedByCpi += 1;
        continue;
      }
      cpiRatio = beginningCpi / endingCpi;
    }
    let sim;
    try {
      sim = dollarCostAverageGrowth(slice, {
        startingCapital: 1,
        horizonMonths: H,
        deploymentMonths: D,
        deploymentTiming: "beginning",
        deploymentConvention: "sweep_final_balance",
        cashMonthlyReturn: cashArgument(slice, cash),
      });
    } catch (error) {
      if (isMissingCashError(error)) {
        diagnostics.excludedByCash += 1;
        continue;
      }
      throw error;
    }
    const lumpUnit = sim.lumpTerminalWealth * cpiRatio;
    const dcaUnit = sim.dcaTerminalWealth * cpiRatio;
    windows.push({
      startMonth,
      endMonth,
      deploymentEndMonth: slice[D - 1].month,
      lumpUnit,
      dcaUnit,
      winner: winnerOf(lumpUnit, dcaUnit),
      lumpLoss: isInvestmentLoss(lumpUnit),
      dcaLoss: isInvestmentLoss(dcaUnit),
      cpiRatio,
      beginningCpi,
      endingCpi,
      uninvestedCashEnd: sim.uninvestedCashEnd,
    });
  }
  const summary = summarizeWindows(windows, inputs.initialCapital);
  const market = marketById(inputs.marketId);
  const base = {
    ok: true,
    error: summary.emptySample ? "empty_sample" : null,
    notices: normalized.notices || [],
    inputs,
    market,
    windows,
    summary,
    diagnostics,
    fingerprints: fingerprintBundle(datasets, inputs),
    conventions: CONVENTIONS,
    coverage: {
      equityFirst: equity[0]?.month || null,
      equityLast: equity[equity.length - 1]?.month || null,
      equityCount: equity.length,
      cashFirst: datasets.cash?.coverage?.firstObservation || null,
      cashLast: datasets.cash?.coverage?.lastCompletedObservation || datasets.cash?.coverage?.lastObservation || null,
      cashCount: datasets.cash?.coverage?.observationCount || datasets.cash?.data?.length || null,
    },
    series: {
      equity,
      cash,
      cpiMap,
    },
  };
  if (summary.emptySample) {
    return { ...base, ok: false, ...emptyReasons(diagnostics, inputs) };
  }
  return base;
}

export function withCapital(result, capital) {
  if (!result) return result;
  if (!(capital > 0)) {
    return { ...result, ok: false, error: "invalid_capital" };
  }
  const inputs = { ...result.inputs, initialCapital: capital };
  return {
    ...result,
    inputs,
    summary: summarizeWindows(result.windows || [], capital),
  };
}

export function simulateScenario(result, startMonth, capital = result?.inputs?.initialCapital) {
  if (!result?.series || !(capital > 0)) return null;
  const row = (result.windows || []).find((item) => item.startMonth === startMonth);
  if (!row) return null;
  const equity = result.series.equity;
  const index = equity.findIndex((item) => item.month === startMonth);
  if (index < 0) return null;
  const H = result.inputs.horizonMonths;
  const slice = equity.slice(index, index + H);
  if (slice.length !== H || slice[H - 1].month !== row.endMonth) return null;
  const sim = dollarCostAverageGrowth(slice, {
    startingCapital: capital,
    horizonMonths: H,
    deploymentMonths: result.inputs.deploymentMonths,
    deploymentTiming: "beginning",
    deploymentConvention: "sweep_final_balance",
    cashMonthlyReturn: cashArgument(slice, result.series.cash),
    includePath: true,
  });
  let path = sim.path;
  if (result.inputs.inflationAdjusted) {
    const beginCpi = row.beginningCpi;
    path = sim.path.map((point) => {
      const level = result.series.cpiMap.get(point.month);
      if (!(level > 0) || !(beginCpi > 0)) {
        return { ...point, lumpWealth: null, dcaWealth: null, invested: null, cash: null, realGap: true };
      }
      const ratio = beginCpi / level;
      return {
        ...point,
        lumpWealth: point.lumpWealth * ratio,
        dcaWealth: point.dcaWealth * ratio,
        invested: point.invested * ratio,
        cash: point.cash * ratio,
        realGap: false,
      };
    });
  }
  const lumpEnding = row.lumpUnit * capital;
  const dcaEnding = row.dcaUnit * capital;
  return {
    startMonth: row.startMonth,
    deploymentEndMonth: row.deploymentEndMonth,
    endMonth: row.endMonth,
    lumpEnding,
    dcaEnding,
    pairedAdvantage: lumpEnding - dcaEnding,
    advantagePctOfCapital: ((row.lumpUnit - row.dcaUnit) * 100),
    winner: row.winner,
    path,
    finalCash: path.length ? path[path.length - 1].cash : null,
    nominalTerminalAgrees: Math.abs(sim.lumpTerminalWealth * (row.cpiRatio || 1) - lumpEnding) <= Math.max(1e-6, capital * 1e-9)
      && Math.abs(sim.dcaTerminalWealth * (row.cpiRatio || 1) - dcaEnding) <= Math.max(1e-6, capital * 1e-9),
  };
}

function csvEscape(value) {
  if (value == null) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildCsv(result) {
  if (!result?.ok || result.summary?.emptySample || !result.windows?.length) return null;
  const inputs = result.inputs;
  const capital = inputs.initialCapital;
  const fp = result.fingerprints || {};
  const lines = [];
  const meta = [
    ["calculator", SLUG],
    ["market_dataset_id", fp.marketDatasetId],
    ["market_fingerprint", fp.marketFingerprint],
    ["cash_dataset_id", fp.cashDatasetId || ""],
    ["cash_fingerprint", fp.cashDatasetId ? fp.cashFingerprint : ""],
    ["fx_dataset_id", fp.fxDatasetId || ""],
    ["fx_fingerprint", fp.fxDatasetId ? fp.fxFingerprint : ""],
    ["cpi_dataset_id", fp.cpiDatasetId || ""],
    ["cpi_fingerprint", fp.cpiDatasetId ? fp.cpiFingerprint : ""],
    ["deployment_timing", CONVENTIONS.deploymentTiming],
    ["deployment_convention", CONVENTIONS.deploymentConvention],
    ["tie_tolerance", CONVENTIONS.tieTolerance],
    ["percentile_method", CONVENTIONS.percentileMethod],
    ["paired_advantage_definition", CONVENTIONS.pairedAdvantage],
    ["cad_conversion", inputs.currency === "CAD" ? CONVENTIONS.cadConversion : ""],
    ["inflation_method", inputs.inflationAdjusted ? CONVENTIONS.inflation : "nominal"],
    ["financial_unit", `${inputs.currency}_${inputs.inflationAdjusted ? "real_beginning_window" : "nominal"}`],
    ["selected_period", inputs.periodPreset],
    ["selected_start", inputs.customStartMonth || ""],
    ["selected_end", inputs.customEndMonth || ""],
    ["eligible_sample_size", result.summary.validWindowCount],
    ["eligible_first_start", result.summary.firstStartMonth],
    ["eligible_last_start", result.summary.lastStartMonth],
    ["assumed_effective_annual_cash_return", inputs.cashMode === "assumed_annual" ? inputs.assumedAnnualCashReturn : ""],
  ];
  for (const [key, value] of meta) lines.push(`# ${key},${csvEscape(value)}`);
  const header = [
    "investment_start_month",
    "final_deployment_month",
    "evaluation_month",
    "market_dataset_id",
    "currency",
    "inflation_treatment",
    "starting_capital",
    "deployment_months",
    "horizon_months",
    "cash_return_mode",
    "cash_dataset_id",
    "assumed_effective_annual_cash_return",
    "lump_sum_ending_wealth",
    "dca_ending_wealth",
    "lump_sum_cumulative_return",
    "dca_cumulative_return",
    "paired_advantage",
    "advantage_pct_of_original_capital",
    "winner",
    "market_fingerprint",
    "cash_fingerprint",
    "fx_fingerprint",
    "cpi_fingerprint",
  ];
  lines.push(header.join(","));
  for (const row of result.windows) {
    const lump = row.lumpUnit * capital;
    const dca = row.dcaUnit * capital;
    const cells = [
      row.startMonth,
      row.deploymentEndMonth,
      row.endMonth,
      fp.marketDatasetId,
      inputs.currency,
      inputs.inflationAdjusted ? "real" : "nominal",
      capital,
      inputs.deploymentMonths,
      inputs.horizonMonths,
      inputs.cashMode,
      fp.cashDatasetId || "",
      inputs.cashMode === "assumed_annual" ? inputs.assumedAnnualCashReturn : "",
      lump,
      dca,
      row.lumpUnit - 1,
      row.dcaUnit - 1,
      lump - dca,
      (row.lumpUnit - row.dcaUnit) * 100,
      row.winner,
      fp.marketFingerprint,
      fp.cashDatasetId ? fp.cashFingerprint : "",
      fp.fxDatasetId ? fp.fxFingerprint : "",
      fp.cpiDatasetId ? fp.cpiFingerprint : "",
    ];
    lines.push(cells.map(csvEscape).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function structuralKey(inputs) {
  return [
    inputs.marketId,
    inputs.currency,
    inputs.inflationAdjusted ? "real" : "nominal",
    inputs.deploymentMonths,
    inputs.evaluationMode,
    inputs.horizonMonths,
    inputs.cashMode,
    inputs.cashMode === "assumed_annual" ? inputs.assumedAnnualCashReturn : "",
    inputs.periodPreset,
    inputs.customStartMonth || "",
    inputs.customEndMonth || "",
  ].join("|");
}
