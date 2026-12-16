import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  loadMonthlyReturnSeries,
  dollarCostAverageGrowth,
  drawdownSeriesFromReturns,
  maxDrawdownAndRecovery,
  cadConvertedMonthlyReturns,
  commonHistoricalCoverage,
  historicalLossProbability,
  historicalRollingReturnWindows,
  calculateRealReturn,
  buildFxRateTable,
  crossRateFromCadQuotes,
} from "../lib/historical-data.js";
import { buildAnnualReturnsFromMonthly } from "../scripts/historical-data/lib/calculator-export-build.mjs";
import { verifyCalculatorManifestAlignment } from "../scripts/historical-data/lib/export-calculator.mjs";
import { compoundReturns } from "../lib/market-index-data.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readExport(exportId) {
  const filePath = path.join(
    root,
    "assets/data/historical/calculator",
    `${exportId}.json`
  );
  return JSON.parse(await readFile(filePath, "utf8"));
}

test("calculator manifest aligns with export files", async () => {
  const result = await verifyCalculatorManifestAlignment();
  assert.equal(result.ok, true, JSON.stringify(result.mismatches));
  assert.ok(result.aligned >= 90);
});

test("incomplete December 2026 excluded from completed USD month-end export", async () => {
  const payload = await readExport("calc-fx-usd-month-end");
  assert.ok(!payload.data.some((row) => row.month === "2026-12"));
  assert.equal(payload.coverage.lastCompletedObservation, "2026-11");
  const incomplete = payload.incompletePeriods || payload.coverage.incompletePeriodsRetainedSeparately;
  assert.ok(incomplete?.some((row) => (row.month || row.period) === "2026-12"));
});

test("daily FX export excludes StatCan monthly placeholders", async () => {
  const canonical = JSON.parse(
    await readFile(path.join(root, "data/historical/normalized/fx-usd-cad-daily.json"), "utf8")
  );
  const dailyExport = await readExport("calc-fx-usd-daily");
  const placeholderDays = canonical.data.filter((row) => row.originalFrequency === "monthly").length;
  assert.ok(placeholderDays > 0);
  assert.equal(dailyExport.data.length, canonical.data.filter((row) => row.originalFrequency === "daily").length);
});

test("annual equity returns use geometric compounding and omit partial 1926", async () => {
  const monthly = loadMonthlyReturnSeries(await readExport("calc-ff-us-broad-market-monthly"));
  const annualExport = await readExport("calc-ff-us-broad-market-annual");
  const { data: completed, partialCalendarYears } = buildAnnualReturnsFromMonthly(monthly, {
    completedOnly: true,
  });
  assert.ok(partialCalendarYears.some((row) => row.year === "1926"));
  assert.ok(!completed.some((row) => row.year === "1926"));
  const y1927 = completed.find((row) => row.year === "1927");
  const months1927 = monthly.filter((row) => row.month.startsWith("1927"));
  const expected = compoundReturns(months1927);
  assert.ok(Math.abs(y1927.return - expected) < 1e-12);
  assert.equal(annualExport.data[0].year, "1927");
});

test("three-factor vs five-factor overlap differences are source-level (RF identical)", async () => {
  const overlap = JSON.parse(
    await readFile(path.join(root, "data/historical/reports/phase2c-us-factor-overlap.json"), "utf8")
  );
  assert.equal(overlap.riskFree.identical, overlap.riskFree.overlapCount);
  assert.ok(overlap.marketTotalReturn.differing > 0);
  assert.ok(overlap.marketTotalReturn.maxAbsDiff <= 0.0100001);
});

test("common historical coverage respects FX lag for CAD conversion", async () => {
  const equity = loadMonthlyReturnSeries(await readExport("calc-ff-us-broad-market-monthly"));
  const fx = await readExport("calc-fx-usd-month-end");
  const converted = cadConvertedMonthlyReturns(
    equity.filter((row) => row.month >= "1951-02" && row.month <= "1951-06"),
    fx
  );
  assert.equal(converted.length, 5);
  const cov = commonHistoricalCoverage([
    { months: converted.map((row) => row.month) },
    { months: equity.map((row) => row.month), requiresPriorFxMonth: true },
  ]);
  assert.ok(cov.firstMonth >= "1951-02");
});

test("historical rolling returns and loss probability exclude invalid windows", () => {
  const returns = [
    { month: "2020-01", return: 0.1 },
    { month: "2020-02", return: -0.05 },
    { month: "2020-03", return: 0.02 },
    { month: "2020-04", return: 0.01 },
  ];
  const windows = historicalRollingReturnWindows(returns, 2);
  assert.equal(windows.length, 3);
  const loss = historicalLossProbability(returns, 2);
  assert.equal(loss.validWindows, 3);
  assert.equal(loss.lossCount, 1);
  assert.equal(loss.zeroReturnCount, 0);
});

test("DCA versus lump sum on browser-facing monthly export", async () => {
  const equity = loadMonthlyReturnSeries(await readExport("calc-ff-us-broad-market-monthly"));
  const window = equity.slice(0, 24);
  const lump = compoundReturns(window);
  const dca = dollarCostAverageGrowth(window, {
    horizonMonths: 24,
    deploymentMonths: 12,
    cashMonthlyReturn: 0,
  });
  assert.ok(dca.lumpGrowthFactor > dca.dcaGrowthFactor);
  assert.ok(Math.abs(dca.lumpTotalReturn - lump) < 1e-12);
});

test("drawdown helpers on browser-facing monthly returns", async () => {
  const equity = loadMonthlyReturnSeries(await readExport("calc-ff-us-broad-market-monthly"));
  const sample = equity.filter((row) => row.month >= "2020-01" && row.month <= "2020-12");
  const series = drawdownSeriesFromReturns(sample);
  const stats = maxDrawdownAndRecovery(series);
  assert.ok(stats.maxDrawdown <= 0);
});

test("FX rate table supports cross rates from CAD quotes", async () => {
  const usd = await readExport("calc-fx-usd-month-end");
  const gbp = await readExport("calc-fx-gbp-month-end");
  const table = buildFxRateTable({ monthEnd: usd });
  assert.equal(table.baseCurrency, "CAD");
  const usdJan = usd.data.find((row) => row.month === "2020-01").value;
  const gbpJan = gbp.data.find((row) => row.month === "2020-01").value;
  const cross = crossRateFromCadQuotes(usdJan, gbpJan);
  assert.ok(cross > 0);
});

test("real returns combine monthly equity with CPI export", async () => {
  const equity = loadMonthlyReturnSeries(await readExport("calc-ff-us-broad-market-monthly"));
  const cpi = await readExport("calc-cpi-usa-monthly-inflation");
  const jan2020Eq = equity.find((row) => row.month === "2020-01");
  const jan2020Inf = cpi.data.find((row) => row.month === "2020-01");
  const real = calculateRealReturn(jan2020Eq.return, jan2020Inf.return);
  assert.ok(Number.isFinite(real));
});