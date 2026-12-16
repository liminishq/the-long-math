import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  calculateCAGR,
  calculateRealReturn,
  calculateRollingReturns,
  compoundReturns,
  getAvailableDateRange,
  getAvailableHoldingPeriods,
  getAvailableHoldingPeriodsFromRows,
  getAvailableIndexes,
  returnsFromIndexLevels,
} from "../lib/market-index-data.js";
import {
  deriveMonthlyReturnPayload,
  generateAnnualReturnPayload,
  normalizeSourceObservations,
} from "../scripts/market-data/lib/pipeline.mjs";
import { validateMarketData } from "../scripts/market-data/lib/validation.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const {
  isPrivateMarketDataPath,
  isExcludedFromDistCopy,
} = require("../build/lib/market-data-copy-policy.js");

function approx(actual, expected, tolerance = 1e-12) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${expected}, got ${actual} (tolerance ${tolerance})`
  );
}

function monthlyRows(startYear, startMonth, count, monthlyReturn = 0.01) {
  return Array.from({ length: count }, (_, index) => {
    const zeroBased = startMonth - 1 + index;
    const year = startYear + Math.floor(zeroBased / 12);
    const month = (zeroBased % 12) + 1;
    return {
      month: `${year}-${String(month).padStart(2, "0")}`,
      return: monthlyReturn,
    };
  });
}

test("compounds returns geometrically and calculates CAGR", () => {
  approx(compoundReturns([0.1, -0.05, 0.02]), 1.1 * 0.95 * 1.02 - 1);
  approx(calculateCAGR([0.21], 2), 0.1);
  assert.equal(calculateCAGR([-1], 10), -1);
  assert.throws(() => compoundReturns([Number.NaN]), /finite decimal/);
  assert.throws(() => compoundReturns([-1.01]), /no less than -1/);
});

test("calculates real return from matching cumulative growth factors", () => {
  approx(calculateRealReturn(0.1, 0.04), 1.1 / 1.04 - 1);

  const nominal = [
    { month: "2024-01", return: 0.05 },
    { month: "2024-02", return: -0.02 },
  ];
  const inflation = [
    { month: "2024-01", return: 0.01 },
    { month: "2024-02", return: 0.005 },
  ];
  approx(
    calculateRealReturn(nominal, inflation),
    (1.05 * 0.98) / (1.01 * 1.005) - 1
  );
  assert.throws(
    () => calculateRealReturn(nominal, inflation.map((row, i) => ({ ...row, month: `2024-0${i + 2}` }))),
    /do not align|missing or unordered/
  );
});

test("derives monthly returns from contiguous total-return index levels", () => {
  const returns = returnsFromIndexLevels([
    { month: "2023-12", value: 100 },
    { month: "2024-01", value: 105 },
    { month: "2024-02", value: 102.9 },
  ]);
  assert.deepEqual(returns.map((row) => row.month), ["2024-01", "2024-02"]);
  approx(returns[0].return, 0.05);
  approx(returns[1].return, -0.02);
  const cpiStyle = returnsFromIndexLevels([
    { date: "2024-01", value: 100 },
    { date: "2024-02", value: 100.5 },
  ]);
  assert.equal(cpiStyle[0].month, "2024-02");
  approx(cpiStyle[0].return, 0.005);
  assert.throws(
    () => returnsFromIndexLevels([{ month: "2024-01", value: 100 }, { month: "2024-03", value: 101 }]),
    /missing, duplicate, or unordered/
  );
});

test("rolling returns support month windows, annual windows, calendar years, and real returns", () => {
  const nominal = monthlyRows(2023, 7, 24, 0.01);
  const inflation = monthlyRows(2023, 7, 24, 0.002);

  const sixMonth = calculateRollingReturns(nominal, { windowMonths: 6 });
  assert.equal(sixMonth.length, 19);
  assert.equal(sixMonth[0].startMonth, "2023-07");
  assert.equal(sixMonth[0].endMonth, "2023-12");
  approx(sixMonth[0].totalReturn, Math.pow(1.01, 6) - 1);

  const calendarYear = calculateRollingReturns(nominal, {
    years: 1,
    calendarYearOnly: true,
  });
  assert.equal(calendarYear.length, 1);
  assert.equal(calendarYear[0].startMonth, "2024-01");
  assert.equal(calendarYear[0].endMonth, "2024-12");

  const real = calculateRollingReturns(nominal, {
    years: 1,
    inflationReturns: inflation,
  });
  approx(real[0].totalReturn, Math.pow(1.01 / 1.002, 12) - 1);
  approx(real[0].annualizedReturn, real[0].totalReturn);
  assert.equal(real[0].returnType, "real_total_return");
});

test("available holding periods reflect the contiguous monthly master asset", () => {
  assert.deepEqual(getAvailableHoldingPeriodsFromRows(monthlyRows(2020, 1, 26)), {
    minMonths: 1,
    maxMonths: 26,
    wholeYears: [1, 2],
  });
  assert.deepEqual(getAvailableHoldingPeriodsFromRows([]), {
    minMonths: 0,
    maxMonths: 0,
    wholeYears: [],
  });
});

test("date-range loaders return derived availability even when envelope options are present", async () => {
  const payload = {
    indexId: "sp500",
    frequency: "monthly",
    returnType: "total_return",
    dividendsReinvested: true,
    data: monthlyRows(2024, 1, 14),
  };
  const fetchImpl = async () => ({ ok: true, json: async () => payload });
  assert.deepEqual(await getAvailableDateRange("sp500", { fetchImpl, includeEnvelope: true }), {
    firstMonth: "2024-01",
    lastMonth: "2025-02",
    monthCount: 14,
  });
  assert.deepEqual(await getAvailableHoldingPeriods("sp500", { fetchImpl, includeEnvelope: true }), {
    minMonths: 1,
    maxMonths: 14,
    wholeYears: [1],
  });
});

test("normalization uses the final trading observation and preserves source provenance", () => {
  const raw = {
    indexId: "sp500",
    inputKind: "levels",
    source: { totalReturnConfirmed: true },
    observations: [
      { sourceDate: "1957-03-28", sourceValue: 100 },
      { sourceDate: "1957-03-29", sourceValue: 101 },
      { sourceDate: "1957-04-30", sourceValue: 105.04 },
    ],
  };
  const normalized = normalizeSourceObservations(raw);
  assert.deepEqual(normalized.data, [
    { month: "1957-03", sourceDate: "1957-03-29", value: 101 },
    { month: "1957-04", sourceDate: "1957-04-30", value: 105.04 },
  ]);
  assert.equal(normalized.source, raw.source);

  const monthly = deriveMonthlyReturnPayload(normalized, "1.0.0");
  assert.deepEqual(monthly.data.map((row) => row.month), ["1957-04"]);
  approx(monthly.data[0].return, 0.04);

  assert.throws(
    () =>
      normalizeSourceObservations({
        ...raw,
        observations: [{ sourceDate: "1957-02-30", sourceValue: 100 }],
      }),
    /Invalid calendar date/
  );
});

test("monthly-return sources reject duplicates and gaps", () => {
  const duplicate = {
    indexId: "sp500",
    inputKind: "returns",
    source: { totalReturnConfirmed: true },
    observations: [
      { sourceDate: "2024-01", sourceValue: 0.01 },
      { sourceDate: "2024-01", sourceValue: 0.02 },
    ],
  };
  assert.throws(() => normalizeSourceObservations(duplicate), /duplicate month/);

  const gap = {
    ...duplicate,
    observations: [
      { sourceDate: "2024-01", sourceValue: 0.01 },
      { sourceDate: "2024-03", sourceValue: 0.02 },
    ],
  };
  const normalized = normalizeSourceObservations(gap);
  assert.throws(() => deriveMonthlyReturnPayload(normalized, "1.0.0"), /missing or unordered/);
});

test("annual generation excludes partial years and compounds complete years", () => {
  const monthly = {
    schemaVersion: 1,
    version: "1.0.0",
    indexId: "sp500",
    frequency: "monthly",
    returnType: "total_return",
    dividendsReinvested: true,
    status: "pending_validation",
    data: monthlyRows(2023, 3, 22, 0.01),
  };
  const annual = generateAnnualReturnPayload(monthly);
  assert.deepEqual(annual.data.map((row) => row.year), ["2024"]);
  approx(annual.data[0].return, Math.pow(1.01, 12) - 1);
});

test("planned indexes are excluded from selectable index results", async () => {
  const registry = {
    indexes: [
      {
        id: "ready",
        status: "active",
        dataStatus: "validated",
        lastAvailableMonth: "2024-12",
      },
      { id: "later", status: "planned" },
      {
        id: "invalid-active",
        status: "active",
        dataStatus: "pending_validation",
        lastAvailableMonth: "2024-12",
      },
    ],
  };
  const fetchImpl = async () => ({ ok: true, json: async () => registry });
  assert.deepEqual((await getAvailableIndexes({ fetchImpl })).map((row) => row.id), ["ready"]);
  assert.equal((await getAvailableIndexes({ fetchImpl, includePlanned: true })).length, 3);
});

test("private provider and normalized market data are excluded from build output", () => {
  assert.equal(isPrivateMarketDataPath("scripts/market-data/source-files/provider.csv"), true);
  assert.equal(isPrivateMarketDataPath("scripts\\market-data\\work\\sp500\\normalized-source.json"), true);
  assert.equal(isPrivateMarketDataPath("assets/data/market-indexes/sp500/monthly-total-returns.json"), false);
});

test("internal historical infrastructure paths are excluded from dist copy", () => {
  assert.equal(isExcludedFromDistCopy("data/historical/sources/kenneth_french/a.zip"), true);
  assert.equal(isExcludedFromDistCopy("data/historical/staging/normalized/x.json"), true);
  assert.equal(isExcludedFromDistCopy("data/historical/normalized/ff-us-broad-market-monthly.json"), true);
  assert.equal(isExcludedFromDistCopy("data/historical/reports/snapshots/x.json"), true);
  assert.equal(isExcludedFromDistCopy("audit-export/PHASE2B_COMPLETION_REPORT.md"), true);
  assert.equal(isExcludedFromDistCopy("assets/data/historical/ff-us-broad-market-monthly.json"), false);
});

test("repository S&P 500 dataset is populated, contiguous, and validated", async () => {
  const result = await validateMarketData(projectRoot);
  assert.deepEqual(result.errors, []);
  assert.equal(result.warnings.some((warning) => warning.includes("sp500")), false);
  assert.deepEqual(result.validated, [
    {
      indexId: "sp500",
      monthlyObservationCount: 455,
      annualObservationCount: 37,
    },
  ]);

  const monthly = JSON.parse(
    await readFile(path.join(projectRoot, "assets/data/market-indexes/sp500/monthly-total-returns.json"), "utf8")
  );
  const annual = JSON.parse(
    await readFile(path.join(projectRoot, "assets/data/market-indexes/sp500/annual-total-returns.json"), "utf8")
  );
  assert.equal(monthly.data[0].month, "1988-03");
  assert.equal(monthly.data[monthly.data.length - 1].month, "2026-01");
  assert.equal(annual.data[0].year, "1989");
  assert.equal(annual.data[annual.data.length - 1].year, "2025");
  const year2023 = annual.data.find((row) => row.year === "2023");
  approx(year2023.return, 10327.83 / 8178.02 - 1, 1e-12);

  const registry = JSON.parse(
    await readFile(path.join(projectRoot, "assets/data/market-indexes/registry.json"), "utf8")
  );
  const fetchImpl = async () => ({ ok: true, json: async () => registry });
  assert.deepEqual((await getAvailableIndexes({ fetchImpl })).map((row) => row.id), ["sp500"]);
});
