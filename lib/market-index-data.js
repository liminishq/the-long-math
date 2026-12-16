const DEFAULT_DATA_ROOT = "/assets/data/market-indexes";
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const INDEX_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function assertIndexId(indexId) {
  if (typeof indexId !== "string" || !INDEX_ID_PATTERN.test(indexId)) {
    throw new TypeError(`Invalid index ID: ${indexId}`);
  }
}

function monthToOrdinal(month) {
  if (typeof month !== "string" || !MONTH_PATTERN.test(month)) {
    throw new TypeError(`Invalid calendar month: ${month}`);
  }
  const [year, monthNumber] = month.split("-").map(Number);
  return year * 12 + monthNumber - 1;
}

function ordinalToMonth(ordinal) {
  if (!Number.isInteger(ordinal)) {
    throw new TypeError("Month ordinal must be an integer");
  }
  const year = Math.floor(ordinal / 12);
  const monthNumber = (ordinal % 12) + 1;
  return `${String(year).padStart(4, "0")}-${String(monthNumber).padStart(2, "0")}`;
}

function addMonths(month, count) {
  if (!Number.isInteger(count)) {
    throw new TypeError("Month count must be an integer");
  }
  return ordinalToMonth(monthToOrdinal(month) + count);
}

function returnValue(value, label = "return") {
  const result =
    typeof value === "object" && value !== null && "return" in value
      ? value.return
      : value;
  if (!isFiniteNumber(result) || result < -1) {
    throw new TypeError(`${label} must be a finite decimal no less than -1`);
  }
  return result;
}

function assertMonthlyReturnRows(rows, label = "monthly returns") {
  if (!Array.isArray(rows)) {
    throw new TypeError(`${label} must be an array`);
  }

  let previousOrdinal = null;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== "object") {
      throw new TypeError(`${label}[${i}] must be an object`);
    }
    const ordinal = monthToOrdinal(row.month);
    returnValue(row, `${label}[${i}].return`);
    if (previousOrdinal !== null && ordinal !== previousOrdinal + 1) {
      const problem = ordinal === previousOrdinal ? "duplicate" : "missing or unordered";
      throw new RangeError(`${label} contains a ${problem} month at ${row.month}`);
    }
    previousOrdinal = ordinal;
  }
  return rows;
}

function compoundReturns(returns) {
  if (!Array.isArray(returns)) {
    throw new TypeError("Returns must be an array");
  }
  let growthFactor = 1;
  for (let i = 0; i < returns.length; i += 1) {
    growthFactor *= 1 + returnValue(returns[i], `returns[${i}]`);
  }
  return growthFactor - 1;
}

function calculateCAGR(returns, years) {
  if (!isFiniteNumber(years) || years <= 0) {
    throw new TypeError("Years must be a finite number greater than zero");
  }
  const totalReturn = compoundReturns(returns);
  const growthFactor = 1 + totalReturn;
  if (growthFactor === 0) return -1;
  return Math.pow(growthFactor, 1 / years) - 1;
}

function calculateRealReturn(nominalReturns, inflationReturns) {
  if (isFiniteNumber(nominalReturns) && isFiniteNumber(inflationReturns)) {
    if (nominalReturns < -1 || inflationReturns <= -1) {
      throw new RangeError("Nominal return must be at least -1 and inflation must be greater than -1");
    }
    return (1 + nominalReturns) / (1 + inflationReturns) - 1;
  }

  if (!Array.isArray(nominalReturns) || !Array.isArray(inflationReturns)) {
    throw new TypeError("Nominal and inflation inputs must both be decimals or both be arrays");
  }
  if (nominalReturns.length !== inflationReturns.length) {
    throw new RangeError("Nominal and inflation series must cover the same number of periods");
  }

  const nominalHasMonths = nominalReturns.some((row) => row && typeof row === "object" && "month" in row);
  const inflationHasMonths = inflationReturns.some((row) => row && typeof row === "object" && "month" in row);
  if (nominalHasMonths !== inflationHasMonths) {
    throw new TypeError("Both series must use month-keyed rows when either series is month-keyed");
  }

  if (nominalHasMonths) {
    assertMonthlyReturnRows(nominalReturns, "nominal returns");
    assertMonthlyReturnRows(inflationReturns, "inflation returns");
    for (let i = 0; i < nominalReturns.length; i += 1) {
      if (nominalReturns[i].month !== inflationReturns[i].month) {
        throw new RangeError(
          `Nominal and inflation months do not align: ${nominalReturns[i].month} versus ${inflationReturns[i].month}`
        );
      }
    }
  }

  const nominalGrowth = 1 + compoundReturns(nominalReturns);
  const inflationGrowth = 1 + compoundReturns(inflationReturns);
  if (inflationGrowth <= 0) {
    throw new RangeError("Cumulative inflation growth factor must be greater than zero");
  }
  return nominalGrowth / inflationGrowth - 1;
}

function returnsFromIndexLevels(levelRows, options = {}) {
  if (!Array.isArray(levelRows)) {
    throw new TypeError("Index levels must be an array");
  }
  if (levelRows.length < 2) return [];

  const monthField =
    options.monthField || (levelRows[0] && "month" in levelRows[0] ? "month" : "date");
  const valueField = options.valueField || "value";
  let previousOrdinal = null;
  for (let i = 0; i < levelRows.length; i += 1) {
    const row = levelRows[i];
    if (!row || typeof row !== "object") {
      throw new TypeError(`index levels[${i}] must be an object`);
    }
    const ordinal = monthToOrdinal(row[monthField]);
    if (!isFiniteNumber(row[valueField]) || row[valueField] <= 0) {
      throw new TypeError(`index levels[${i}].${valueField} must be a positive finite number`);
    }
    if (previousOrdinal !== null && ordinal !== previousOrdinal + 1) {
      throw new RangeError(
        `Index levels contain a missing, duplicate, or unordered month at ${row[monthField]}`
      );
    }
    previousOrdinal = ordinal;
  }

  const result = [];
  for (let i = 1; i < levelRows.length; i += 1) {
    result.push({
      month: levelRows[i][monthField],
      return: levelRows[i][valueField] / levelRows[i - 1][valueField] - 1,
    });
  }
  return result;
}

function alignInflationReturns(monthlyReturns, inflationReturns) {
  if (inflationReturns == null) return null;
  assertMonthlyReturnRows(inflationReturns, "inflation returns");
  const byMonth = new Map(inflationReturns.map((row) => [row.month, row]));
  return monthlyReturns.map((row) => {
    const inflation = byMonth.get(row.month);
    if (!inflation) {
      throw new RangeError(`Inflation return is missing for ${row.month}`);
    }
    return inflation;
  });
}

function calculateRollingReturns(monthlyReturns, options = {}) {
  assertMonthlyReturnRows(monthlyReturns);

  const yearsProvided = options.years != null;
  const monthsProvided = options.windowMonths != null;
  if (!yearsProvided && !monthsProvided) {
    throw new TypeError("Provide either years or windowMonths");
  }

  let windowMonths;
  if (yearsProvided) {
    if (!Number.isInteger(options.years) || options.years <= 0) {
      throw new TypeError("Years must be a positive integer");
    }
    windowMonths = options.years * 12;
  } else {
    if (!Number.isInteger(options.windowMonths) || options.windowMonths <= 0) {
      throw new TypeError("windowMonths must be a positive integer");
    }
    windowMonths = options.windowMonths;
  }

  if (yearsProvided && monthsProvided && options.windowMonths !== windowMonths) {
    throw new RangeError("years and windowMonths describe different holding periods");
  }
  if (options.calendarYearOnly && windowMonths % 12 !== 0) {
    throw new RangeError("Calendar-year-only windows must contain a whole number of years");
  }

  const alignedInflation = alignInflationReturns(monthlyReturns, options.inflationReturns);
  const results = [];

  for (let start = 0; start + windowMonths <= monthlyReturns.length; start += 1) {
    const end = start + windowMonths;
    const nominalWindow = monthlyReturns.slice(start, end);
    const startMonth = nominalWindow[0].month;
    const endMonth = nominalWindow[nominalWindow.length - 1].month;

    if (options.calendarYearOnly) {
      if (!startMonth.endsWith("-01") || !endMonth.endsWith("-12")) continue;
    }

    const nominalTotalReturn = compoundReturns(nominalWindow);
    let totalReturn = nominalTotalReturn;
    let inflationTotalReturn = null;
    if (alignedInflation) {
      const inflationWindow = alignedInflation.slice(start, end);
      inflationTotalReturn = compoundReturns(inflationWindow);
      totalReturn = calculateRealReturn(nominalWindow, inflationWindow);
    }

    results.push({
      startMonth,
      endMonth,
      months: windowMonths,
      years: windowMonths / 12,
      returnType: alignedInflation ? "real_total_return" : "nominal_total_return",
      totalReturn,
      annualizedReturn: calculateCAGR([totalReturn], windowMonths / 12),
      nominalTotalReturn,
      inflationTotalReturn,
    });
  }

  return results;
}

function getAvailableHoldingPeriodsFromRows(monthlyReturns) {
  assertMonthlyReturnRows(monthlyReturns);
  const maxMonths = monthlyReturns.length;
  return {
    minMonths: maxMonths > 0 ? 1 : 0,
    maxMonths,
    wholeYears: Array.from({ length: Math.floor(maxMonths / 12) }, (_, index) => index + 1),
  };
}

function dataUrl(dataRoot, suffix) {
  return `${String(dataRoot || DEFAULT_DATA_ROOT).replace(/\/+$/, "")}/${suffix}`;
}

async function loadJson(url, fetchImpl) {
  const fetcher = fetchImpl || globalThis.fetch;
  if (typeof fetcher !== "function") {
    throw new Error("A fetch implementation is required to load market-index data");
  }
  const response = await fetcher(url);
  if (!response || !response.ok) {
    throw new Error(`Failed to load market-index data: ${url}`);
  }
  return response.json();
}

async function getIndexRegistry(options = {}) {
  return loadJson(dataUrl(options.dataRoot, "registry.json"), options.fetchImpl);
}

async function getAvailableIndexes(options = {}) {
  const registry = await getIndexRegistry(options);
  const indexes = Array.isArray(registry.indexes) ? registry.indexes : [];
  if (options.includePlanned === true) return indexes;
  return indexes.filter(
    (index) =>
      index.status === "active" &&
      index.dataStatus === "validated" &&
      typeof index.lastAvailableMonth === "string"
  );
}

async function getIndexMetadata(indexId, options = {}) {
  assertIndexId(indexId);
  return loadJson(dataUrl(options.dataRoot, `${indexId}/metadata.json`), options.fetchImpl);
}

async function getMonthlyReturns(indexId, options = {}) {
  assertIndexId(indexId);
  const payload = await loadJson(
    dataUrl(options.dataRoot, `${indexId}/monthly-total-returns.json`),
    options.fetchImpl
  );
  if (payload.returnType !== "total_return" || payload.dividendsReinvested !== true) {
    throw new Error(`${indexId} is not a confirmed total-return dataset`);
  }
  assertMonthlyReturnRows(payload.data);
  return options.includeEnvelope ? payload : payload.data;
}

async function getAnnualReturns(indexId, options = {}) {
  assertIndexId(indexId);
  const payload = await loadJson(
    dataUrl(options.dataRoot, `${indexId}/annual-total-returns.json`),
    options.fetchImpl
  );
  return options.includeEnvelope ? payload : payload.data;
}

async function getAvailableDateRange(indexId, options = {}) {
  const rows = await getMonthlyReturns(indexId, { ...options, includeEnvelope: false });
  if (rows.length === 0) return null;
  return {
    firstMonth: rows[0].month,
    lastMonth: rows[rows.length - 1].month,
    monthCount: rows.length,
  };
}

async function getAvailableHoldingPeriods(indexId, options = {}) {
  const rows = await getMonthlyReturns(indexId, { ...options, includeEnvelope: false });
  return getAvailableHoldingPeriodsFromRows(rows);
}

export {
  DEFAULT_DATA_ROOT,
  MONTH_PATTERN,
  addMonths,
  assertMonthlyReturnRows,
  calculateCAGR,
  calculateRealReturn,
  calculateRollingReturns,
  compoundReturns,
  getAvailableDateRange,
  getAvailableHoldingPeriods,
  getAvailableHoldingPeriodsFromRows,
  getAvailableIndexes,
  getAnnualReturns,
  getIndexMetadata,
  getIndexRegistry,
  getMonthlyReturns,
  monthToOrdinal,
  ordinalToMonth,
  returnsFromIndexLevels,
};
