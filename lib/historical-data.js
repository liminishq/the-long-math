import {
  addMonths,
  assertMonthlyReturnRows,
  calculateCAGR,
  calculateRealReturn,
  calculateRollingReturns,
  compoundReturns,
  getMonthlyReturns,
  monthToOrdinal,
} from "./market-index-data.js";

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

function resolveCashReturn(cashMonthlyReturn, monthIndex, monthLabel) {
  if (Array.isArray(cashMonthlyReturn)) {
    const row = cashMonthlyReturn[monthIndex];
    if (row == null) {
      throw new RangeError(`Missing cash return for month index ${monthIndex}`);
    }
    if (typeof row === "object" && row.month != null && row.month !== monthLabel) {
      throw new RangeError(
        `Cash return month ${row.month} does not align with investment month ${monthLabel}`
      );
    }
    return returnDecimal(row);
  }
  if (!isFiniteNumber(cashMonthlyReturn) || cashMonthlyReturn < -1) {
    throw new TypeError("cashMonthlyReturn must be a finite decimal no less than -1");
  }
  return cashMonthlyReturn;
}

export function loadMonthlyReturnSeries(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) {
    return payload.data.map((row) => ({
      month: row.month,
      return: row.return,
    }));
  }
  throw new TypeError("Expected monthly return series");
}

export function historicalLumpSumGrowth(monthlyReturns, months) {
  if (!Number.isInteger(months) || months <= 0) {
    throw new TypeError("months must be a positive integer");
  }
  const window = monthlyReturns.slice(0, months);
  if (window.length < months) {
    throw new RangeError(
      `Insufficient return history: requested ${months} months, have ${window.length}`
    );
  }
  assertMonthlyReturnRows(window, "investment returns");
  return compoundReturns(window);
}

/**
 * Equal-starting-capital comparison: immediate lump-sum vs gradual deployment
 * of capital already available at the start (not periodic contributions from income).
 *
 * Timing, for each month in order:
 * 1. Deployment. `beginning` (default) invests before that month's returns.
 *    `end` invests after that month's market and cash returns.
 *    On every deployment month except the last, the amount is
 *    min(startingCapital / deploymentMonths, cash still held).
 *    On the final scheduled deployment month the default convention invests the
 *    entire remaining cash balance, including interest accrued on cash so far.
 *    `deploymentConvention: "fixed_tranche"` keeps the fixed tranche and can
 *    leave residual cash after the last scheduled deployment.
 * 2. The invested balance then earns that month's market return when timing is
 *    `beginning` (already invested) or, when timing is `end`, earns the market
 *    return before the deployment step.
 * 3. Cash still uninvested earns `cashMonthlyReturn` for that month. With
 *    `beginning` timing, cash interest is applied after the deployment and
 *    after the market return. With `end` timing, cash interest is applied
 *    before the deployment, so the final tranche includes that month's cash interest.
 * The lump-sum balance earns the market return every month and never earns the cash return.
 */
export function dollarCostAverageGrowth(monthlyReturns, options = {}) {
  let config = options;
  if (typeof options === "number") {
    config = {
      horizonMonths: options,
      deploymentMonths: options,
      cashMonthlyReturn: arguments.length >= 3 ? arguments[2] : 0,
    };
  }

  const startingCapital =
    config.startingCapital != null ? config.startingCapital : 1;
  const horizonMonths = config.horizonMonths ?? config.months;
  const deploymentMonths = config.deploymentMonths ?? horizonMonths;
  if (config.deploymentTiming != null && config.deploymentTiming !== "beginning" && config.deploymentTiming !== "end") {
    throw new TypeError('deploymentTiming must be "beginning" or "end"');
  }
  const deploymentTiming = config.deploymentTiming ?? "beginning";
  const deploymentConvention = config.deploymentConvention ?? "sweep_final_balance";
  if (deploymentConvention !== "sweep_final_balance" && deploymentConvention !== "fixed_tranche") {
    throw new TypeError('deploymentConvention must be "sweep_final_balance" or "fixed_tranche"');
  }
  const cashMonthlyReturn = config.cashMonthlyReturn ?? 0;
  const includePath = Boolean(config.includePath);

  if (!isFiniteNumber(startingCapital) || startingCapital <= 0) {
    throw new TypeError("startingCapital must be a positive finite number");
  }
  if (!Number.isInteger(horizonMonths) || horizonMonths <= 0) {
    throw new TypeError("horizonMonths must be a positive integer");
  }
  if (!Number.isInteger(deploymentMonths) || deploymentMonths <= 0) {
    throw new TypeError("deploymentMonths must be a positive integer");
  }
  if (deploymentMonths > horizonMonths) {
    throw new RangeError("deploymentMonths cannot exceed horizonMonths");
  }

  const window = monthlyReturns.slice(0, horizonMonths);
  if (window.length < horizonMonths) {
    throw new RangeError(
      `Insufficient return history: requested ${horizonMonths} months, have ${window.length}`
    );
  }
  assertMonthlyReturnRows(window, "investment returns");

  const tranche = startingCapital / deploymentMonths;
  let invested = 0;
  let cash = startingCapital;
  let lumpWealth = startingCapital;
  const cashExposureFloor = Math.abs(startingCapital) * 1e-12;
  const cashIsExposed = () => Math.abs(cash) > cashExposureFloor;
  const path = includePath
    ? [
        {
          month: addMonths(window[0].month, -1),
          point: "initial",
          lumpWealth: startingCapital,
          dcaWealth: startingCapital,
          invested: 0,
          cash: startingCapital,
          deploymentCompleted: false,
        },
      ]
    : null;

  for (let t = 0; t < horizonMonths; t += 1) {
    const marketReturn = returnDecimal(window[t]);

    const deployTranche = () => {
      if (t >= deploymentMonths) return;
      const finalScheduledTranche = t === deploymentMonths - 1;
      const deploy =
        finalScheduledTranche && deploymentConvention === "sweep_final_balance"
          ? cash
          : Math.min(tranche, cash);
      cash -= deploy;
      invested += deploy;
    };

    if (deploymentTiming === "beginning") {
      deployTranche();
    }

    invested *= 1 + marketReturn;
    // A scalar cash rate is validated every month. An array observation is
    // required only while undeployed cash remains. After the balance is gone,
    // a missing later observation does not invent a cash return.
    if (Array.isArray(cashMonthlyReturn)) {
      if (cashIsExposed()) {
        cash *= 1 + resolveCashReturn(cashMonthlyReturn, t, window[t].month);
      }
    } else {
      const cashReturn = resolveCashReturn(cashMonthlyReturn, t, window[t].month);
      if (cashIsExposed()) cash *= 1 + cashReturn;
    }
    lumpWealth *= 1 + marketReturn;

    if (deploymentTiming === "end") {
      deployTranche();
    }

    if (path) {
      path.push({
        month: window[t].month,
        point: "month_end",
        lumpWealth,
        dcaWealth: invested + cash,
        invested,
        cash,
        deploymentCompleted: t >= deploymentMonths - 1,
      });
    }
  }

  const dcaTerminalWealth = invested + cash;
  const lumpTerminalWealth = lumpWealth;
  const dcaGrowthFactor = dcaTerminalWealth / startingCapital;
  const lumpGrowthFactor = lumpTerminalWealth / startingCapital;

  return {
    startingCapital,
    horizonMonths,
    deploymentMonths,
    deploymentTiming,
    deploymentConvention,
    terminalMonth: window[horizonMonths - 1].month,
    dcaTerminalWealth: dcaTerminalWealth,
    lumpTerminalWealth: lumpTerminalWealth,
    dcaGrowthFactor,
    lumpGrowthFactor,
    dcaTotalReturn: dcaGrowthFactor - 1,
    lumpTotalReturn: lumpGrowthFactor - 1,
    uninvestedCashEnd: cash,
    investedWealthEnd: invested,
    ...(path ? { path } : {}),
  };
}

export function drawdownSeriesFromReturns(monthlyReturns, options = {}) {
  const initialWealth = options.initialWealth ?? 1;
  if (!isFiniteNumber(initialWealth) || initialWealth <= 0) {
    throw new TypeError("initialWealth must be a positive finite number");
  }
  assertMonthlyReturnRows(monthlyReturns, "monthly returns");

  let index = initialWealth;
  let peak = initialWealth;
  const series = [];
  if (options.includeInitialObservation !== false && monthlyReturns.length) {
    const firstMonth = monthlyReturns[0].month;
    const initialMonth =
      options.initialMonth ??
      addMonths(firstMonth, -1);
    series.push({ month: initialMonth, level: initialWealth, drawdown: 0 });
  }
  for (const row of monthlyReturns) {
    index *= 1 + returnDecimal(row);
    if (index > peak) peak = index;
    const drawdown = index / peak - 1;
    series.push({ month: row.month, level: index, drawdown });
  }
  return series;
}

export function maxDrawdownAndRecovery(drawdownSeries) {
  let maxDrawdown = 0;
  let troughMonth = null;
  for (const row of drawdownSeries) {
    if (row.drawdown < maxDrawdown) {
      maxDrawdown = row.drawdown;
      troughMonth = row.month;
    }
  }
  let recoveryMonth = null;
  if (troughMonth) {
    const startIndex = drawdownSeries.findIndex((row) => row.month === troughMonth);
    const peakBefore = drawdownSeries
      .slice(0, startIndex)
      .reduce((max, row) => Math.max(max, row.level), drawdownSeries[0]?.level ?? 1);
    for (let i = startIndex + 1; i < drawdownSeries.length; i += 1) {
      if (drawdownSeries[i].level >= peakBefore) {
        recoveryMonth = drawdownSeries[i].month;
        break;
      }
    }
  }
  return { maxDrawdown, troughMonth, recoveryMonth };
}

export function cadReturnFromUsdReturn(usdReturn, cadPerUsdStart, cadPerUsdEnd) {
  if (!isFiniteNumber(usdReturn) || usdReturn < -1) {
    throw new TypeError("usdReturn must be a finite decimal no less than -1");
  }
  if (!(cadPerUsdStart > 0) || !(cadPerUsdEnd > 0)) {
    throw new RangeError("FX observations must be positive");
  }
  return (1 + usdReturn) * (cadPerUsdEnd / cadPerUsdStart) - 1;
}

/** Canonical storage: CAD per one unit of foreign currency. */
export function convertCadPerForeignToForeignPerCad(cadPerForeign) {
  if (!(cadPerForeign > 0)) {
    throw new RangeError("cadPerForeign must be positive");
  }
  return 1 / cadPerForeign;
}

/** Cross-rate from aligned CAD-quoted bilateral rates: foreignB per foreignA. */
export function crossRateFromCadQuotes(cadPerForeignA, cadPerForeignB) {
  if (!(cadPerForeignA > 0) || !(cadPerForeignB > 0)) {
    throw new RangeError("CAD quote observations must be positive");
  }
  return cadPerForeignA / cadPerForeignB;
}

export function convertWithCadQuote(amount, cadPerForeign, direction = "foreign_to_cad") {
  if (!isFiniteNumber(amount)) {
    throw new TypeError("amount must be finite");
  }
  if (!(cadPerForeign > 0)) {
    throw new RangeError("cadPerForeign must be positive");
  }
  if (direction === "foreign_to_cad") {
    return amount * cadPerForeign;
  }
  if (direction === "cad_to_foreign") {
    return amount / cadPerForeign;
  }
  throw new TypeError('direction must be "foreign_to_cad" or "cad_to_foreign"');
}

export function withdrawalSimulationPath(
  monthlyReturns,
  initialBalance,
  annualWithdrawalRate,
  months
) {
  if (!isFiniteNumber(initialBalance) || initialBalance <= 0) {
    throw new TypeError("initialBalance must be a positive finite number");
  }
  if (!isFiniteNumber(annualWithdrawalRate) || annualWithdrawalRate < 0) {
    throw new TypeError("annualWithdrawalRate must be a non-negative finite number");
  }
  if (!Number.isInteger(months) || months <= 0) {
    throw new TypeError("months must be a positive integer");
  }

  const monthlyWithdrawal = (initialBalance * annualWithdrawalRate) / 12;
  let balance = initialBalance;
  const path = [];
  const window = monthlyReturns.slice(0, months);
  if (window.length < months) {
    throw new RangeError(
      `Insufficient return history: requested ${months} months, have ${window.length}`
    );
  }
  assertMonthlyReturnRows(window, "monthly returns");

  let depletedMonth = null;
  let unpaidWithdrawalsTotal = 0;

  for (const row of window) {
    balance *= 1 + returnDecimal(row);
    let withdrawalPaid = monthlyWithdrawal;
    if (balance <= 0) {
      if (depletedMonth == null) depletedMonth = row.month;
      withdrawalPaid = 0;
      unpaidWithdrawalsTotal += monthlyWithdrawal;
      balance = 0;
      path.push({
        month: row.month,
        balance: 0,
        withdrawalRequested: monthlyWithdrawal,
        withdrawalPaid: 0,
        unpaidThisMonth: monthlyWithdrawal,
        portfolioDepleted: true,
      });
      continue;
    }

    if (balance <= monthlyWithdrawal) {
      unpaidWithdrawalsTotal += monthlyWithdrawal - balance;
      withdrawalPaid = balance;
      balance = 0;
      if (depletedMonth == null) depletedMonth = row.month;
    } else {
      balance -= monthlyWithdrawal;
      if (balance === 0 && depletedMonth == null) depletedMonth = row.month;
    }

    path.push({
      month: row.month,
      balance,
      withdrawalRequested: monthlyWithdrawal,
      withdrawalPaid,
      unpaidThisMonth: monthlyWithdrawal - withdrawalPaid,
      portfolioDepleted: depletedMonth != null,
    });
  }

  return {
    path,
    depletedMonth,
    unpaidWithdrawalsTotal,
    portfolioDepleted: depletedMonth != null,
    finalBalance: path.length ? path[path.length - 1].balance : initialBalance,
  };
}

export const CALCULATOR_MANIFEST_PATH = "/assets/data/historical/calculator-manifest.json";
export const RECOMMENDED_CALCULATOR_EXPORTS = {
  usBroadMarketMonthly: "calc-ff-us-broad-market-monthly",
  usBroadMarketAnnual: "calc-ff-us-broad-market-annual",
  usRiskFreeMonthly: "calc-ff-us-risk-free-monthly",
  sp500Monthly: "calc-market-index-sp500-monthly",
  canadaCpiMonthlyInflation: "calc-cpi-canada-monthly-inflation",
  usaCpiMonthlyInflation: "calc-cpi-usa-monthly-inflation",
  canadaCpiMonthlyIndex: "calc-cpi-canada-monthly-index",
  usaCpiMonthlyIndex: "calc-cpi-usa-monthly-index",
  usdCadMonthEnd: "calc-fx-usd-month-end",
  canadaLibra3mTbillMonthly: "calc-libra-ca-3m-tbill-monthly",
  canadaCorraMonthlyCompounded: "calc-boc-corra-monthly-compounded-return",
};

const datasetCache = new Map();

export async function fetchCalculatorManifest(options = {}) {
  const base = options.dataRoot ?? "";
  const url = `${base}${CALCULATOR_MANIFEST_PATH}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Calculator manifest fetch failed: ${response.status}`);
  }
  return response.json();
}

export function listCalculatorDatasets(manifest) {
  if (!manifest?.datasets) return [];
  return manifest.datasets.map((row) => ({ ...row }));
}

export async function loadCalculatorDataset(exportId, options = {}) {
  const cacheKey = options.dataRoot ? `${options.dataRoot}:${exportId}` : exportId;
  if (!options.bypassCache && datasetCache.has(cacheKey)) {
    return datasetCache.get(cacheKey);
  }
  const base = options.dataRoot ?? "";
  let assetPath;
  if (options.manifest) {
    const entry = options.manifest.datasets?.find((row) => row.exportId === exportId);
    if (!entry) throw new RangeError(`Export id not in manifest: ${exportId}`);
    assetPath = entry.browserAssetPath;
  } else {
    assetPath = `assets/data/historical/calculator/${exportId}.json`;
  }
  const url =
    base.length > 0
      ? `${base.replace(/\/$/, "")}/${assetPath.replace(/^\//, "")}`
      : `/${assetPath.replace(/^\//, "")}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Dataset fetch failed for ${exportId}: ${response.status}`);
  const payload = await response.json();
  if (!options.bypassCache) datasetCache.set(cacheKey, payload);
  return payload;
}

export function getDatasetCoverage(payload) {
  const coverage = payload.coverage ?? {};
  return {
    firstObservation: coverage.firstObservation ?? payload.data?.[0]?.month ?? payload.data?.[0]?.year ?? payload.data?.[0]?.day ?? null,
    lastObservation: coverage.lastObservation ?? null,
    lastCompletedObservation: coverage.lastCompletedObservation ?? coverage.lastObservation ?? null,
    observationCount: coverage.observationCount ?? payload.data?.length ?? 0,
    documentedGaps: coverage.documentedGaps ?? [],
    partialCalendarYears: coverage.partialCalendarYears ?? payload.partialCalendarYears?.map((row) => row.year) ?? [],
  };
}

/**
 * Observation validity (dates, duplicates, order, values) is separate from
 * month-to-month continuity. Documented gaps are allowed in the stored series.
 * A selected window must itself be continuous.
 */
export function selectMonthlyReturnWindow(monthlyReturns, startMonth, endMonth) {
  assertMonthlyReturnObservations(monthlyReturns, "monthly returns");
  monthToOrdinal(startMonth);
  monthToOrdinal(endMonth);
  if (monthToOrdinal(startMonth) > monthToOrdinal(endMonth)) {
    throw new RangeError("startMonth is after endMonth");
  }
  const selected = monthlyReturns.filter((row) => row.month >= startMonth && row.month <= endMonth);
  if (selected.length > 1 && !windowIsContiguous(selected)) {
    throw new RangeError(
      `Selected window ${startMonth} to ${endMonth} is not continuous`
    );
  }
  return selected;
}

export function findMissingMonths(monthlyReturns) {
  if (!monthlyReturns.length) return [];
  const missing = [];
  let previousMonth = null;
  for (const row of monthlyReturns) {
    if (previousMonth != null) {
      let cursor = addMonths(previousMonth, 1);
      while (monthToOrdinal(cursor) < monthToOrdinal(row.month)) {
        missing.push(cursor);
        cursor = addMonths(cursor, 1);
      }
    }
    previousMonth = row.month;
  }
  return missing;
}

/**
 * Rejects invalid dates, duplicates, unordered months, and non-finite returns below -100%.
 * Does not require the series to be free of calendar gaps.
 */
function assertMonthlyReturnObservations(rows, label = "monthly returns") {
  if (!Array.isArray(rows)) {
    throw new TypeError(`${label} must be an array`);
  }
  const seen = new Set();
  let previousOrdinal = null;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== "object") {
      throw new TypeError(`${label}[${i}] must be an object`);
    }
    const ordinal = monthToOrdinal(row.month);
    returnDecimal(row);
    if (seen.has(row.month)) {
      throw new RangeError(`${label} contains a duplicate month at ${row.month}`);
    }
    seen.add(row.month);
    if (previousOrdinal !== null && ordinal <= previousOrdinal) {
      throw new RangeError(`${label} contains an unordered month at ${row.month}`);
    }
    previousOrdinal = ordinal;
  }
  return rows;
}

function windowIsContiguous(rows) {
  for (let i = 1; i < rows.length; i += 1) {
    if (monthToOrdinal(rows[i].month) !== monthToOrdinal(rows[i - 1].month) + 1) return false;
  }
  return true;
}

function fxMapFromExport(payload) {
  return new Map((payload.data || []).map((row) => [row.month, row.value]));
}

/**
 * Monthly USD return at month T needs FX month-end at T-1 and T (CAD per USD).
 * The returned month is the first month `cadConvertedMonthlyReturns` can actually compute.
 */
export function earliestUsableCadConvertedReturnMonth(fxMonthEndPayload, firstReturnMonth) {
  const eligibility = cadConvertedReturnEligibility(fxMonthEndPayload, firstReturnMonth);
  return eligibility.firstMonth;
}

/**
 * Earliest and latest months for which a currency-adjusted return can be calculated,
 * using the same FX pairing rules as `cadConvertedMonthlyReturns`.
 */
export function cadConvertedReturnEligibility(fxMonthEndPayload, firstReturnMonth, usdMonthlyReturns = null) {
  const fxMonths = (fxMonthEndPayload?.data || []).map((row) => row.month).filter(Boolean).sort();
  if (!fxMonths.length) {
    return emptyCoverage(["No FX month-end observations"]);
  }
  let returns = usdMonthlyReturns;
  if (!returns) {
    if (!firstReturnMonth) return emptyCoverage(["No return start month"]);
    const lastFx = fxMonths[fxMonths.length - 1];
    if (monthToOrdinal(firstReturnMonth) > monthToOrdinal(lastFx)) {
      return emptyCoverage(["Return history starts after FX coverage"]);
    }
    returns = [];
    let cursor = firstReturnMonth;
    while (monthToOrdinal(cursor) <= monthToOrdinal(lastFx)) {
      returns.push({ month: cursor, return: 0 });
      cursor = addMonths(cursor, 1);
    }
  }
  const converted = cadConvertedMonthlyReturns(returns, fxMonthEndPayload);
  return commonHistoricalCoverage([{ months: converted.map((row) => row.month) }]);
}

export function cadConvertedMonthlyReturns(usdMonthlyReturns, fxMonthEndPayload) {
  const fx = fxMapFromExport(fxMonthEndPayload);
  const output = [];
  for (const row of usdMonthlyReturns) {
    const priorMonth = addMonths(row.month, -1);
    const startFx = fx.get(priorMonth);
    const endFx = fx.get(row.month);
    if (startFx == null || endFx == null) continue;
    output.push({
      month: row.month,
      return: cadReturnFromUsdReturn(row.return, startFx, endFx),
    });
  }
  return output;
}

export function alignMonthlySeriesByMonth(left, right) {
  const rightMap = new Map(right.map((row) => [row.month, row]));
  const alignedLeft = [];
  const alignedRight = [];
  for (const row of left) {
    const partner = rightMap.get(row.month);
    if (!partner) continue;
    alignedLeft.push(row);
    alignedRight.push(partner);
  }
  return { left: alignedLeft, right: alignedRight };
}

function emptyCoverage(notes = []) {
  return {
    months: [],
    firstMonth: null,
    lastMonth: null,
    observationCount: 0,
    gaps: [],
    continuousSegments: [],
    empty: true,
    notes,
  };
}

function validMonthList(months) {
  const valid = [];
  const invalid = [];
  for (const month of months) {
    try {
      monthToOrdinal(month);
      valid.push(month);
    } catch {
      invalid.push(month);
    }
  }
  return { valid, invalid };
}

export function commonHistoricalCoverage(seriesList) {
  if (!Array.isArray(seriesList) || seriesList.length === 0) {
    throw new TypeError("seriesList must be a non-empty array");
  }
  let intersection = null;
  const notes = [];
  for (const item of seriesList) {
    const rawMonths = (item.months || item.data?.map((row) => row.month) || []).filter(Boolean);
    const { valid, invalid } = validMonthList(rawMonths);
    if (invalid.length) {
      notes.push(`Ignored invalid month labels: ${invalid.slice(0, 5).join(", ")}`);
    }
    let set = new Set(valid);
    if (item.requiresPriorFxMonth) {
      notes.push("Monthly currency-adjusted returns require both the preceding and current month-end FX observations");
      set = new Set(
        [...set].filter((month) => {
          try {
            return set.has(addMonths(month, -1));
          } catch {
            return false;
          }
        })
      );
    }
    if (intersection == null) intersection = set;
    else intersection = new Set([...intersection].filter((month) => set.has(month)));
  }
  const sorted = [...(intersection || [])].sort();
  if (sorted.length === 0) {
    return emptyCoverage(notes);
  }
  const gaps = [];
  const continuousSegments = [];
  let segmentStart = sorted[0];
  let previous = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    const expected = addMonths(previous, 1);
    if (sorted[i] !== expected) {
      let cursor = expected;
      while (monthToOrdinal(cursor) < monthToOrdinal(sorted[i])) {
        gaps.push(cursor);
        cursor = addMonths(cursor, 1);
      }
      continuousSegments.push({ firstMonth: segmentStart, lastMonth: previous });
      segmentStart = sorted[i];
    }
    previous = sorted[i];
  }
  continuousSegments.push({ firstMonth: segmentStart, lastMonth: previous });
  return {
    months: sorted,
    firstMonth: sorted[0],
    lastMonth: sorted[sorted.length - 1],
    observationCount: sorted.length,
    gaps,
    continuousSegments,
    empty: false,
    notes,
  };
}

/**
 * Compounded returns inside this absolute band are classified as zero.
 * The band absorbs floating-point noise; it is not a financial rounding rule.
 */
export const HISTORICAL_RETURN_ZERO_TOLERANCE = 1e-12;

export function historicalRollingReturnWindows(monthlyReturns, windowMonths) {
  if (!Number.isInteger(windowMonths) || windowMonths <= 0) {
    throw new TypeError("windowMonths must be a positive integer");
  }
  assertMonthlyReturnObservations(monthlyReturns, "monthly returns");
  const windows = [];
  for (let i = 0; i + windowMonths <= monthlyReturns.length; i += 1) {
    const slice = monthlyReturns.slice(i, i + windowMonths);
    if (!windowIsContiguous(slice)) continue;
    windows.push({
      startMonth: slice[0].month,
      endMonth: slice[slice.length - 1].month,
      totalReturn: compoundReturns(slice),
    });
  }
  return windows;
}

export function historicalLossProbability(monthlyReturns, windowMonths) {
  const windows = historicalRollingReturnWindows(monthlyReturns, windowMonths);
  let losses = 0;
  let zero = 0;
  for (const row of windows) {
    if (Math.abs(row.totalReturn) <= HISTORICAL_RETURN_ZERO_TOLERANCE) zero += 1;
    else if (row.totalReturn < 0) losses += 1;
  }
  return {
    horizonMonths: windowMonths,
    validWindows: windows.length,
    lossCount: losses,
    zeroReturnCount: zero,
    lossFrequency: windows.length ? losses / windows.length : null,
    zeroTolerance: HISTORICAL_RETURN_ZERO_TOLERANCE,
    note: "Historical frequency is not a forecast of future outcomes. Compounded returns within zeroTolerance of zero are counted as zero, not as losses.",
  };
}

export function buildFxRateTable(exportsByKind, options = {}) {
  const baseCurrency = options.baseCurrency ?? "CAD";
  if (baseCurrency !== "CAD") {
    throw new RangeError("Only CAD base is implemented; use inverse or cross helpers for other bases.");
  }
  const monthEnd = exportsByKind.monthEnd;
  if (!monthEnd) throw new TypeError("exportsByKind.monthEnd required");
  const rows = monthEnd.data.map((row) => ({ month: row.month, cadPerForeign: row.value }));
  return {
    baseCurrency: "CAD",
    quoteOrientation: "CAD_per_unit_foreign",
    rows,
    methodologyNote:
      "Direct observations in CAD per foreign unit. Inverse and cross rates should use convertCadPerForeignToForeignPerCad / crossRateFromCadQuotes.",
  };
}

export {
  calculateCAGR,
  calculateRealReturn,
  calculateRollingReturns,
  compoundReturns,
  getMonthlyReturns,
  monthToOrdinal,
  addMonths,
};