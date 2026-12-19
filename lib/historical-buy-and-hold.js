/**
 * Endpoint-based helpers for lump-sum buy-and-hold historical windows.
 *
 * Terminal CAD conversion and inflation adjustment require valid beginning
 * and ending FX / CPI observations. They do not require every intermediate
 * month. Monthly converted-return helpers are the wrong tool for this job.
 *
 * CPI index levels are monthly price-level measurements, not exact
 * point-in-time month-end quotations.
 */

import {
  addMonths,
  HISTORICAL_RETURN_ZERO_TOLERANCE,
  monthToOrdinal,
} from "./historical-data.js";

export { HISTORICAL_RETURN_ZERO_TOLERANCE };

const PERCENTILE_METHOD =
  "linear_interpolation_between_adjacent_ordered_observations";

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function returnDecimal(row) {
  const value =
    typeof row === "object" && row !== null && "return" in row ? row.return : row;
  if (!isFiniteNumber(value) || value < -1) {
    throw new TypeError("Return must be a finite decimal no less than -1");
  }
  return value;
}

export function monthLevelMapFromExport(payload, valueKeys = ["index", "value"]) {
  const map = new Map();
  for (const row of payload?.data || []) {
    if (!row || typeof row.month !== "string") continue;
    let value;
    for (const key of valueKeys) {
      if (isFiniteNumber(row[key])) {
        value = row[key];
        break;
      }
    }
    if (value != null) map.set(row.month, value);
  }
  return map;
}

/**
 * Unhedged USD investment converted to CAD using completed month-end FX
 * (CAD per 1 USD) at the window endpoints only.
 *
 * growthFactorCAD = growthFactorUSD × endingFX / beginningFX
 */
export function endpointCurrencyConvertedGrowth(usdGrowthFactor, beginningFx, endingFx) {
  if (!isFiniteNumber(usdGrowthFactor) || usdGrowthFactor < 0) {
    throw new TypeError("usdGrowthFactor must be a finite number >= 0");
  }
  if (!isFiniteNumber(beginningFx) || beginningFx <= 0) {
    throw new TypeError("beginningFx must be a positive finite CAD-per-USD rate");
  }
  if (!isFiniteNumber(endingFx) || endingFx <= 0) {
    throw new TypeError("endingFx must be a positive finite CAD-per-USD rate");
  }
  return usdGrowthFactor * (endingFx / beginningFx);
}

/**
 * Real growth from nominal growth and CPI index levels at the window endpoints.
 *
 * realGrowthFactor = nominalGrowthFactor × beginningCPI / endingCPI
 */
export function endpointInflationAdjustedGrowth(
  nominalGrowthFactor,
  beginningCpi,
  endingCpi
) {
  if (!isFiniteNumber(nominalGrowthFactor) || nominalGrowthFactor < 0) {
    throw new TypeError("nominalGrowthFactor must be a finite number >= 0");
  }
  if (!isFiniteNumber(beginningCpi) || beginningCpi <= 0) {
    throw new TypeError("beginningCpi must be a positive finite index level");
  }
  if (!isFiniteNumber(endingCpi) || endingCpi <= 0) {
    throw new TypeError("endingCpi must be a positive finite index level");
  }
  return nominalGrowthFactor * (beginningCpi / endingCpi);
}

export function annualizedReturnFromGrowth(growthFactor, years) {
  if (!isFiniteNumber(years) || years <= 0) {
    throw new TypeError("years must be a finite number greater than zero");
  }
  if (!isFiniteNumber(growthFactor) || growthFactor < 0) return null;
  if (growthFactor === 0) return -1;
  const annualized = Math.pow(growthFactor, 1 / years) - 1;
  return Number.isFinite(annualized) ? annualized : null;
}

export function growthFactorFromAnnualized(annualizedReturn, years) {
  if (!isFiniteNumber(years) || years <= 0) {
    throw new TypeError("years must be a finite number greater than zero");
  }
  if (!isFiniteNumber(annualizedReturn) || annualizedReturn < -1) return null;
  if (annualizedReturn === -1) return 0;
  const growth = Math.pow(1 + annualizedReturn, years);
  return Number.isFinite(growth) && growth >= 0 ? growth : null;
}

export function compoundGrowthFactor(returns) {
  let growth = 1;
  for (let i = 0; i < returns.length; i += 1) {
    growth *= 1 + returnDecimal(returns[i]);
    if (growth === 0) return 0;
  }
  if (!Number.isFinite(growth) || growth < 0) return 0;
  return growth;
}

export function prefixGrowthFactors(monthlyReturns) {
  const prefix = new Array(monthlyReturns.length + 1);
  prefix[0] = 1;
  for (let i = 0; i < monthlyReturns.length; i += 1) {
    const next = prefix[i] * (1 + returnDecimal(monthlyReturns[i]));
    prefix[i + 1] = Number.isFinite(next) && next >= 0 ? next : 0;
  }
  return prefix;
}

export function windowGrowthFromPrefix(prefix, monthlyReturns, startIndex, length) {
  const denom = prefix[startIndex];
  const numer = prefix[startIndex + length];
  if (denom !== 0 && Number.isFinite(denom) && Number.isFinite(numer) && numer >= 0) {
    return numer / denom;
  }
  return compoundGrowthFactor(monthlyReturns.slice(startIndex, startIndex + length));
}

function windowIsContiguousByOrdinal(ordinals, startIndex, length) {
  return ordinals[startIndex + length - 1] === ordinals[startIndex] + length - 1;
}

function isLoss(totalReturn, tolerance = HISTORICAL_RETURN_ZERO_TOLERANCE) {
  if (!isFiniteNumber(totalReturn)) return false;
  if (Math.abs(totalReturn) <= tolerance) return false;
  return totalReturn < 0;
}

function isBelowThreshold(annualizedReturn, threshold, tolerance = HISTORICAL_RETURN_ZERO_TOLERANCE) {
  if (!isFiniteNumber(annualizedReturn) || !isFiniteNumber(threshold)) return false;
  if (Math.abs(annualizedReturn - threshold) <= tolerance) return false;
  return annualizedReturn < threshold;
}

/**
 * Linear interpolation between adjacent ordered observations.
 * For n sorted values and p in [0, 1]: h = (n - 1) * p.
 */
export function linearPercentile(sortedValues, p) {
  if (!Array.isArray(sortedValues) || sortedValues.length === 0) return null;
  if (!isFiniteNumber(p) || p < 0 || p > 1) {
    throw new TypeError("percentile p must be a finite number in [0, 1]");
  }
  if (sortedValues.length === 1) return sortedValues[0];
  const h = (sortedValues.length - 1) * p;
  const i = Math.floor(h);
  const f = h - i;
  if (i >= sortedValues.length - 1) return sortedValues[sortedValues.length - 1];
  return sortedValues[i] + f * (sortedValues[i + 1] - sortedValues[i]);
}

export function applyEndpointAdjustments(usdGrowthFactor, options = {}) {
  let growth = usdGrowthFactor;
  if (options.convertToCad) {
    if (options.beginningFx == null || options.endingFx == null) return null;
    growth = endpointCurrencyConvertedGrowth(growth, options.beginningFx, options.endingFx);
  }
  if (options.inflationAdjust) {
    if (options.beginningCpi == null || options.endingCpi == null) return null;
    growth = endpointInflationAdjustedGrowth(growth, options.beginningCpi, options.endingCpi);
  }
  if (!isFiniteNumber(growth) || growth < 0) return null;
  return growth;
}

/**
 * Rolling lump-sum buy-and-hold windows of exactly `windowMonths` contiguous
 * equity returns. FX and CPI are applied at endpoints only.
 *
 * beginning FX/CPI: month immediately before the first included equity return
 * ending FX/CPI: the final included equity return month
 */
export function rollingBuyAndHoldWindows(monthlyReturns, options = {}) {
  const windowMonths = options.windowMonths;
  if (!Number.isInteger(windowMonths) || windowMonths <= 0) {
    throw new TypeError("windowMonths must be a positive integer");
  }
  if (!Array.isArray(monthlyReturns)) {
    throw new TypeError("monthlyReturns must be an array");
  }

  const convertToCad = Boolean(options.convertToCad);
  const inflationAdjust = Boolean(options.inflationAdjust);
  const fxByMonth = options.fxByMonth || new Map();
  const cpiByMonth = options.cpiByMonth || new Map();
  const analysisStart = options.firstIncludedReturnMonth || null;
  const analysisEnd = options.lastIncludedReturnMonth || null;
  const startOrdinal = analysisStart ? monthToOrdinal(analysisStart) : null;
  const endOrdinal = analysisEnd ? monthToOrdinal(analysisEnd) : null;

  const n = monthlyReturns.length;
  const ordinals = new Array(n);
  const seen = new Set();
  let previousOrdinal = null;
  for (let i = 0; i < n; i += 1) {
    const row = monthlyReturns[i];
    if (!row || typeof row !== "object") {
      throw new TypeError(`monthlyReturns[${i}] must be an object`);
    }
    const ordinal = monthToOrdinal(row.month);
    returnDecimal(row);
    if (seen.has(row.month)) {
      throw new RangeError(`monthlyReturns contains a duplicate month at ${row.month}`);
    }
    seen.add(row.month);
    if (previousOrdinal !== null && ordinal <= previousOrdinal) {
      throw new RangeError(`monthlyReturns contains an unordered month at ${row.month}`);
    }
    ordinals[i] = ordinal;
    previousOrdinal = ordinal;
  }

  const prefix = prefixGrowthFactors(monthlyReturns);
  const holdingYears = windowMonths / 12;
  const windows = [];

  for (let i = 0; i + windowMonths <= n; i += 1) {
    if (!windowIsContiguousByOrdinal(ordinals, i, windowMonths)) continue;

    const startMonth = monthlyReturns[i].month;
    const endMonth = monthlyReturns[i + windowMonths - 1].month;
    const firstOrd = ordinals[i];
    const lastOrd = ordinals[i + windowMonths - 1];

    if (startOrdinal != null && firstOrd < startOrdinal) continue;
    if (endOrdinal != null && lastOrd > endOrdinal) continue;

    const usdGrowth = windowGrowthFromPrefix(prefix, monthlyReturns, i, windowMonths);
    const beginMonth = addMonths(startMonth, -1);
    const beginningFx = convertToCad ? fxByMonth.get(beginMonth) : null;
    const endingFx = convertToCad ? fxByMonth.get(endMonth) : null;
    const beginningCpi = inflationAdjust ? cpiByMonth.get(beginMonth) : null;
    const endingCpi = inflationAdjust ? cpiByMonth.get(endMonth) : null;

    if (convertToCad) {
      if (!isFiniteNumber(beginningFx) || beginningFx <= 0) continue;
      if (!isFiniteNumber(endingFx) || endingFx <= 0) continue;
    }
    if (inflationAdjust) {
      if (!isFiniteNumber(beginningCpi) || beginningCpi <= 0) continue;
      if (!isFiniteNumber(endingCpi) || endingCpi <= 0) continue;
    }

    const growthFactor = applyEndpointAdjustments(usdGrowth, {
      convertToCad,
      inflationAdjust,
      beginningFx,
      endingFx,
      beginningCpi,
      endingCpi,
    });
    if (growthFactor == null) continue;

    const annualizedReturn = annualizedReturnFromGrowth(growthFactor, holdingYears);
    if (annualizedReturn == null) continue;

    windows.push({
      startMonth,
      endMonth,
      windowMonths,
      holdingYears,
      usdGrowthFactor: usdGrowth,
      growthFactor,
      cumulativeReturn: growthFactor - 1,
      annualizedReturn,
      beginningFx: convertToCad ? beginningFx : null,
      endingFx: convertToCad ? endingFx : null,
      beginningCpi: inflationAdjust ? beginningCpi : null,
      endingCpi: inflationAdjust ? endingCpi : null,
    });
  }

  return windows;
}

export function intersectWindowsByDates(left, right) {
  const rightKeys = new Set(right.map((row) => `${row.startMonth}|${row.endMonth}`));
  const leftFiltered = left.filter((row) => rightKeys.has(`${row.startMonth}|${row.endMonth}`));
  const leftKeys = new Set(leftFiltered.map((row) => `${row.startMonth}|${row.endMonth}`));
  const rightFiltered = right.filter((row) => leftKeys.has(`${row.startMonth}|${row.endMonth}`));
  leftFiltered.sort((a, b) => (a.startMonth < b.startMonth ? -1 : a.startMonth > b.startMonth ? 1 : 0));
  rightFiltered.sort((a, b) => (a.startMonth < b.startMonth ? -1 : a.startMonth > b.startMonth ? 1 : 0));
  return { left: leftFiltered, right: rightFiltered };
}

function pickExtremeWindow(windows, preferMax) {
  if (!windows.length) return null;
  let picked = windows[0];
  for (let i = 1; i < windows.length; i += 1) {
    const row = windows[i];
    const better = preferMax
      ? row.annualizedReturn > picked.annualizedReturn
      : row.annualizedReturn < picked.annualizedReturn;
    const tied =
      Math.abs(row.annualizedReturn - picked.annualizedReturn) <= HISTORICAL_RETURN_ZERO_TOLERANCE;
    if (better || (tied && row.startMonth < picked.startMonth)) {
      picked = row;
    }
  }
  return picked;
}

export function summarizeBuyAndHoldWindows(windows, options = {}) {
  const initialInvestment = options.initialInvestment ?? 1;
  const threshold = options.annualizedThreshold ?? 0;
  const holdingYears = options.holdingYears ?? windows[0]?.holdingYears ?? null;
  const tolerance = options.tolerance ?? HISTORICAL_RETURN_ZERO_TOLERANCE;

  if (!isFiniteNumber(initialInvestment) || initialInvestment <= 0) {
    throw new TypeError("initialInvestment must be a positive finite number");
  }

  const validWindowCount = windows.length;
  if (!validWindowCount) {
    return {
      validWindowCount: 0,
      holdingYears,
      initialInvestment,
      annualizedThreshold: threshold,
      lossCount: 0,
      zeroReturnCount: 0,
      shortfallCount: 0,
      lossFrequency: null,
      shortfallFrequency: null,
      emptySample: true,
      noLossesObserved: false,
      best: null,
      worst: null,
      percentiles: null,
      firstStartMonth: null,
      lastStartMonth: null,
      firstEndMonth: null,
      lastEndMonth: null,
      percentileMethod: PERCENTILE_METHOD,
      zeroTolerance: tolerance,
    };
  }

  let lossCount = 0;
  let zeroReturnCount = 0;
  let shortfallCount = 0;
  const cagrs = [];
  for (const row of windows) {
    cagrs.push(row.annualizedReturn);
    if (Math.abs(row.cumulativeReturn) <= tolerance) zeroReturnCount += 1;
    else if (isLoss(row.cumulativeReturn, tolerance)) lossCount += 1;
    if (isBelowThreshold(row.annualizedReturn, threshold, tolerance)) shortfallCount += 1;
  }
  cagrs.sort((a, b) => a - b);

  const fromCagr = (cagr, interpolated) => {
    const growth = growthFactorFromAnnualized(cagr, holdingYears);
    return {
      annualizedReturn: cagr,
      cumulativeReturn: growth == null ? null : growth - 1,
      endingValue: growth == null ? null : initialInvestment * growth,
      interpolated,
    };
  };

  const bestWindow = pickExtremeWindow(windows, true);
  const worstWindow = pickExtremeWindow(windows, false);
  const percentileSpecs = [
    ["best", 1],
    ["p90", 0.9],
    ["p75", 0.75],
    ["median", 0.5],
    ["p25", 0.25],
    ["p10", 0.1],
    ["worst", 0],
  ];
  const percentiles = {};
  for (const [name, p] of percentileSpecs) {
    const interpolated = name !== "best" && name !== "worst";
    const cagr = interpolated ? linearPercentile(cagrs, p) : name === "best"
      ? bestWindow.annualizedReturn
      : worstWindow.annualizedReturn;
    percentiles[name] = {
      ...fromCagr(cagr, interpolated),
      startMonth: interpolated ? null : name === "best" ? bestWindow.startMonth : worstWindow.startMonth,
      endMonth: interpolated ? null : name === "best" ? bestWindow.endMonth : worstWindow.endMonth,
    };
  }

  const starts = windows.map((row) => row.startMonth).sort();
  const ends = windows.map((row) => row.endMonth).sort();

  return {
    validWindowCount,
    holdingYears,
    initialInvestment,
    annualizedThreshold: threshold,
    lossCount,
    zeroReturnCount,
    shortfallCount,
    lossFrequency: lossCount / validWindowCount,
    shortfallFrequency: shortfallCount / validWindowCount,
    emptySample: false,
    noLossesObserved: lossCount === 0,
    best: {
      ...fromCagr(bestWindow.annualizedReturn, false),
      startMonth: bestWindow.startMonth,
      endMonth: bestWindow.endMonth,
    },
    worst: {
      ...fromCagr(worstWindow.annualizedReturn, false),
      startMonth: worstWindow.startMonth,
      endMonth: worstWindow.endMonth,
    },
    percentiles,
    firstStartMonth: starts[0],
    lastStartMonth: starts[starts.length - 1],
    firstEndMonth: ends[0],
    lastEndMonth: ends[ends.length - 1],
    percentileMethod: PERCENTILE_METHOD,
    zeroTolerance: tolerance,
  };
}

export function endingValueFromGrowth(growthFactor, initialInvestment) {
  if (!isFiniteNumber(growthFactor) || growthFactor < 0) return null;
  if (!isFiniteNumber(initialInvestment) || initialInvestment <= 0) return null;
  return initialInvestment * growthFactor;
}

export {
  isLoss,
  isBelowThreshold,
  PERCENTILE_METHOD,
};
