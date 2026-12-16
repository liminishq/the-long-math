import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  dollarCostAverageGrowth,
  drawdownSeriesFromReturns,
  historicalLumpSumGrowth,
  maxDrawdownAndRecovery,
  withdrawalSimulationPath,
} from "../lib/historical-data.js";
import { deriveCpiMetrics } from "../scripts/historical-data/lib/cpi-ingest.mjs";
import { deriveFxAggregates, inferObservationCadence } from "../scripts/historical-data/lib/boc-valet.mjs";
import { isMissingFrenchValue, parseFrenchDateToken } from "../scripts/historical-data/lib/dates.mjs";
import { parseFrenchFactorTable } from "../scripts/historical-data/lib/french.mjs";
import { validateNormalizedDataset } from "../scripts/historical-data/lib/validation.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("equal-capital DCA: flat market and zero cash returns growth factor 1.0", () => {
  const flat = [
    { month: "2020-01", return: 0 },
    { month: "2020-02", return: 0 },
  ];
  const result = dollarCostAverageGrowth(flat, {
    startingCapital: 1,
    horizonMonths: 2,
    deploymentMonths: 2,
    cashMonthlyReturn: 0,
  });
  assert.ok(Math.abs(result.dcaGrowthFactor - 1) < 1e-12);
  assert.ok(Math.abs(result.lumpGrowthFactor - 1) < 1e-12);
});

test("equal-capital DCA: rising market lump-sum beats gradual deployment", () => {
  const rising = [
    { month: "2020-01", return: 0.1 },
    { month: "2020-02", return: 0.1 },
    { month: "2020-03", return: 0.1 },
  ];
  const result = dollarCostAverageGrowth(rising, {
    horizonMonths: 3,
    deploymentMonths: 3,
  });
  assert.ok(result.lumpTerminalWealth > result.dcaTerminalWealth);
});

test("equal-capital DCA: cash interest on undeployed balance", () => {
  const flat = [
    { month: "2020-01", return: 0 },
    { month: "2020-02", return: 0 },
  ];
  const withCash = dollarCostAverageGrowth(flat, {
    horizonMonths: 2,
    deploymentMonths: 2,
    cashMonthlyReturn: 0.01,
  });
  assert.ok(withCash.dcaGrowthFactor > 1);
  assert.ok(Math.abs(withCash.lumpGrowthFactor - 1) < 1e-12);
});

test("equal-capital DCA: immediate lump deployment over longer horizon", () => {
  const monthly = [
    { month: "2020-01", return: 0.05 },
    { month: "2020-02", return: 0 },
    { month: "2020-03", return: 0 },
    { month: "2020-04", return: 0 },
  ];
  const result = dollarCostAverageGrowth(monthly, {
    horizonMonths: 4,
    deploymentMonths: 1,
    deploymentTiming: "beginning",
  });
  const lumpOnlyFirstMonth = 1.05;
  assert.ok(Math.abs(result.lumpGrowthFactor - lumpOnlyFirstMonth) < 1e-12);
});

test("drawdown series includes initial wealth observation", () => {
  const monthly = [
    { month: "2020-01", return: -0.2 },
    { month: "2020-02", return: 0.05 },
  ];
  const series = drawdownSeriesFromReturns(monthly, { initialMonth: "2019-12" });
  assert.equal(series[0].drawdown, 0);
  assert.equal(series[0].level, 1);
  const summary = maxDrawdownAndRecovery(series);
  assert.ok(summary.maxDrawdown < 0);
});

test("withdrawal simulation records depletion without negative balance", () => {
  const crash = [
    { month: "2020-01", return: -0.95 },
    { month: "2020-02", return: 0 },
    { month: "2020-03", return: 0 },
  ];
  const sim = withdrawalSimulationPath(crash, 100_000, 0.48, 3);
  assert.equal(sim.portfolioDepleted, true);
  assert.ok(sim.unpaidWithdrawalsTotal > 0);
  for (const row of sim.path) {
    assert.ok(row.balance >= 0);
  }
});

test("CPI monthly inflation only between consecutive calendar months", () => {
  const rows = [
    { month: "2025-08", index: 100 },
    { month: "2025-09", index: 110 },
    { month: "2025-11", index: 99 },
  ];
  const derived = deriveCpiMetrics(rows, { geography: "USA" });
  assert.deepEqual(derived.missingSourceMonths, ["2025-10"]);
  assert.equal(derived.monthlyInflation.length, 1);
  assert.equal(derived.monthlyInflation[0].month, "2025-09");
  assert.ok(Math.abs(derived.monthlyInflation[0].return - 0.1) < 1e-12);
  assert.equal(derived.multiMonthInflation.length, 1);
  assert.equal(derived.multiMonthInflation[0].endMonth, "2025-11");
  assert.equal(derived.multiMonthInflation[0].spanMonths, 2);
});

test("BLS 2025 annual average uses eleven published months when October missing", () => {
  const months = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "11", "12"];
  const rows = months.map((month, index) => ({
    month: `2025-${month}`,
    index: 100 + index,
  }));
  const derived = deriveCpiMetrics(rows, { geography: "USA" });
  const y2025 = derived.annualAverageIndex.find((row) => row.year === "2025");
  assert.ok(y2025);
  assert.equal(y2025.completeness, "incomplete_calendar_year_official_11_month_average");
  assert.equal(y2025.monthsIncluded.length, 11);
});

test("validation rejects empty, duplicate, invalid return and impossible dates", () => {
  const empty = validateNormalizedDataset({
    datasetId: "x",
    frequency: "monthly",
    data: [],
  });
  assert.equal(empty.ok, false);

  const duplicate = validateNormalizedDataset({
    datasetId: "x",
    frequency: "monthly",
    returnType: "total_return",
    data: [
      { month: "2024-01", return: 0.01 },
      { month: "2024-01", return: 0.02 },
    ],
  });
  assert.equal(duplicate.ok, false);

  const badReturn = validateNormalizedDataset({
    datasetId: "x",
    frequency: "monthly",
    returnType: "total_return",
    data: [{ month: "2024-01", return: -1.5 }],
  });
  assert.equal(badReturn.ok, false);

  const badDay = validateNormalizedDataset({
    datasetId: "x",
    frequency: "daily",
    type: "exchange_rate",
    data: [{ day: "2024-02-30", value: 1.2 }],
  });
  assert.equal(badDay.ok, false);

  const nested = validateNormalizedDataset({
    datasetId: "ff",
    frequency: "monthly",
    seriesType: "factor_bundle",
    data: {
      marketTotalReturn: [{ month: "2024-01", return: -2 }],
    },
  });
  assert.equal(nested.ok, false);
});

test("French missing-value markers and extreme losses", () => {
  assert.equal(isMissingFrenchValue("-99.99"), true);
  assert.equal(isMissingFrenchValue("-95"), false);
  assert.equal(parseFrenchDateToken("20240102", "daily"), "2024-01-02");
});

test("French parser retains header row and detects factor table", () => {
  const sample = `Intro text
Date,Mkt-RF,SMB,RF
202401,1.0,0.1,0.2
202402,-95.0,0.0,0.1
Annual Factors:
`;
  const parsed = parseFrenchFactorTable(sample, { frequency: "monthly" });
  assert.equal(parsed.columnSeries["Mkt-RF"].length, 2);
  assert.ok(Math.abs(parsed.columnSeries["Mkt-RF"][1].return + 0.95) < 1e-12);
});

test("FX aggregates flag month-to-date and exclude from default backtest set", () => {
  const rows = [
    { day: "2024-01-15", value: 1.3 },
    { day: "2024-01-31", value: 1.31 },
    { day: "2024-02-10", value: 1.32 },
  ];
  const agg = deriveFxAggregates(rows);
  const jan = agg.monthEnd.find((row) => row.month === "2024-01");
  const feb = agg.monthEnd.find((row) => row.month === "2024-02");
  assert.equal(jan.completeness, "complete");
  assert.equal(feb.completeness, "month_to_date");
  assert.equal(feb.includeInHistoricalBacktests, false);
  assert.ok(!agg.backtestDefault.fxMonthEnd.some((row) => row.month === "2024-02"));
});

test("BoC cadence inference recognizes weekly spacing", () => {
  const cadence = inferObservationCadence(["2024-01-03", "2024-01-10", "2024-01-17", "2024-01-24"]);
  assert.equal(cadence, "weekly");
});

test("normalized US CPI file documents October 2025 gap after recompute", async () => {
  const filePath = path.join(projectRoot, "data/historical/normalized/cpi-usa-all-items-monthly.json");
  const payload = JSON.parse(await readFile(filePath, "utf8"));
  assert.ok(payload.derived.missingSourceMonths.includes("2025-10"));
  const novMonthly = payload.derived.monthlyInflation.find((row) => row.month === "2025-11");
  assert.equal(novMonthly, undefined);
  const multi = payload.derived.multiMonthInflation.find((row) => row.endMonth === "2025-11");
  assert.ok(multi);
  assert.equal(multi.spanMonths, 2);
});

test("market index registry firstUsableMonth matches validated observations", async () => {
  const registry = JSON.parse(
    await readFile(path.join(projectRoot, "assets/data/market-indexes/registry.json"), "utf8")
  );
  const sp500 = registry.indexes.find((row) => row.id === "sp500");
  assert.equal(sp500.firstUsableMonth, "1988-03");
});

test("historicalLumpSumGrowth requires sufficient contiguous observations", () => {
  const monthly = [{ month: "2020-01", return: 0.01 }];
  assert.throws(() => historicalLumpSumGrowth(monthly, 3), /Insufficient return history/);
});