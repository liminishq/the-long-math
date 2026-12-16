import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  marketTotalReturnFromFactors,
  percentPointsToDecimal,
  compoundDailyToMonthly,
  convertForeignReturnToCad,
  inflationRateFromCpiLevels,
} from "../scripts/historical-data/lib/returns.mjs";
import { parseFrenchFactorTable, buildMarketAndRiskFreeSeries } from "../scripts/historical-data/lib/french.mjs";
import { validateNormalizedDataset } from "../scripts/historical-data/lib/validation.mjs";
import {
  cadReturnFromUsdReturn,
  dollarCostAverageGrowth,
  drawdownSeriesFromReturns,
  historicalLumpSumGrowth,
  maxDrawdownAndRecovery,
  withdrawalSimulationPath,
} from "../lib/historical-data.js";
import { compoundReturns, calculateRealReturn } from "../lib/market-index-data.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("converts French percentage points to decimal market total return", () => {
  assert.equal(percentPointsToDecimal(2.5), 0.025);
  assert.ok(Math.abs(marketTotalReturnFromFactors(2.5, 0.3) - 0.028) < 1e-12);
});

test("parses embedded French monthly factor sample", () => {
  const sample = `This is a header
Date,Mkt-RF,SMB,HML,RF
192607,2.50,0.10,0.20,0.30
192608,-1.10,0.00,0.10,0.25
Annual Factors:
`;
  const parsed = parseFrenchFactorTable(sample, { frequency: "monthly" });
  const { marketTotalReturn, riskFree } = buildMarketAndRiskFreeSeries(parsed.columnSeries);
  assert.equal(marketTotalReturn.length, 2);
  assert.equal(marketTotalReturn[0].period, "1926-07");
  assert.ok(Math.abs(marketTotalReturn[0].return - 0.028) < 1e-12);
  assert.ok(Math.abs(riskFree[1].return - 0.0025) < 1e-12);
});

test("compounds daily returns to monthly geometrically", () => {
  const monthly = compoundDailyToMonthly([
    { period: "2024-01-02", return: 0.01 },
    { period: "2024-01-03", return: -0.005 },
    { period: "2024-02-01", return: 0.02 },
  ]);
  assert.equal(monthly.length, 2);
  assert.ok(Math.abs(monthly[0].return - (1.01 * 0.995 - 1)) < 1e-12);
});

test("calculates CPI inflation and real returns", () => {
  const inflation = inflationRateFromCpiLevels(100, 102);
  assert.ok(Math.abs(inflation - 0.02) < 1e-12);
  assert.ok(Math.abs(calculateRealReturn(0.05, inflation) - (1.05 / 1.02 - 1)) < 1e-12);
});

test("converts USD returns to CAD using FX ratio", () => {
  const cad = convertForeignReturnToCad(0.1, 1.3, 1.4);
  assert.ok(Math.abs(cad - ((1.1 * 1.4) / 1.3 - 1)) < 1e-12);
  assert.ok(Math.abs(cadReturnFromUsdReturn(0.1, 1.3, 1.4) - cad) < 1e-12);
});

test("infrastructure reference simulations on synthetic returns", () => {
  const monthly = [
    { month: "2020-01", return: 0.02 },
    { month: "2020-02", return: -0.1 },
    { month: "2020-03", return: 0.05 },
    { month: "2020-04", return: 0.01 },
  ];
  assert.ok(Math.abs(historicalLumpSumGrowth(monthly, 4) - compoundReturns(monthly)) < 1e-12);
  const dca = dollarCostAverageGrowth(monthly, {
    horizonMonths: 4,
    deploymentMonths: 4,
    cashMonthlyReturn: 0,
  });
  assert.ok(dca.dcaGrowthFactor > 0);
  assert.ok(dca.lumpGrowthFactor > 0);
  const drawdowns = drawdownSeriesFromReturns(monthly);
  const summary = maxDrawdownAndRecovery(drawdowns);
  assert.ok(summary.maxDrawdown < 0);
  const withdrawal = withdrawalSimulationPath(monthly, 1_000_000, 0.04, 4);
  assert.equal(withdrawal.path.length, 4);
});

test("normalized registry exists after ingestion", async () => {
  const registryPath = path.join(projectRoot, "data/historical/registry.json");
  const text = await readFile(registryPath, "utf8");
  const registry = JSON.parse(text);
  assert.ok(registry.datasetCount > 0);
  const usMarket = registry.datasets.find((d) => d.id === "ff-us-broad-market-monthly");
  if (usMarket) {
    assert.equal(usMarket.validationStatus, "passed");
  }
});

test("validates malformed return series", () => {
  const invalid = validateNormalizedDataset({
    datasetId: "x",
    frequency: "monthly",
    data: [
      { month: "2024-01", return: -1.5 },
      { month: "2024-01", return: 0.01 },
    ],
  });
  assert.equal(invalid.ok, false);
});