import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCsv,
  computeHistoricalReturns,
  DEFAULTS,
  headlineLossFrequencyDisplay,
  isLocaleMoneyInput,
  parseLocaleMoney,
  primaryWindowCount,
} from "../calculators/historical-stock-market-returns/engine.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadDefaultDatasets() {
  const read = async (id) =>
    JSON.parse(await readFile(path.join(root, "assets/data/historical/calculator", `${id}.json`), "utf8"));
  return {
    equity: await read("calc-ff-us-broad-market-monthly"),
    fx: await read("calc-fx-usd-month-end"),
    usaCpi: await read("calc-cpi-usa-monthly-index"),
    canadaCpi: await read("calc-cpi-canada-monthly-index"),
  };
}

function approx(actual, expected, tol, label) {
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} vs ${expected}`);
}

test("primaryWindowCount uses result.primary.windows", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns(DEFAULTS, datasets);
  assert.equal(result.windows, undefined);
  assert.ok(result.primary.windows.length > 0);
  assert.equal(primaryWindowCount(result), result.primary.windows.length);
});

test("loss headline frequencies stay on losses at nonzero threshold", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns(
    { ...DEFAULTS, annualizedThreshold: 0.06, comparison: "usd_real" },
    datasets
  );
  const display = headlineLossFrequencyDisplay(result);
  approx(display.primary, 0.0461, 0.002, "nominal loss frequency");
  approx(display.comparison, 0.1236, 0.002, "real loss frequency");
  approx(display.primaryShortfall, 0.1873, 0.003, "nominal shortfall below 6%");
  approx(display.comparisonShortfall, 0.369, 0.005, "real shortfall below 6%");
  assert.notEqual(display.primary, display.comparisonShortfall);
});

test("monetary input rejects malformed and hex values", () => {
  assert.equal(parseLocaleMoney("10,000"), 10000);
  assert.equal(parseLocaleMoney("10 000,50"), 10000.5);
  assert.ok(!isLocaleMoneyInput("1 2 3"));
  assert.ok(!isLocaleMoneyInput("0x10"));
  assert.ok(!isLocaleMoneyInput("-100"));
  assert.ok(!isLocaleMoneyInput("0"));
  assert.ok(Number.isNaN(parseLocaleMoney("1 2 3")));
});

test("default ten-year median ending values scale with 10000 investment", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns({ ...DEFAULTS, comparison: "usd_real" }, datasets);
  const nominal = result.primary.summary.percentiles.median.endingValue;
  const real = result.comparison.summary.percentiles.median.endingValue;
  approx(nominal, 28863, 500, "USD nominal median ending");
  approx(real, 21154, 500, "USD real median ending");
});

test("CSV includes rolling window rows when primary has windows", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns(DEFAULTS, datasets);
  const csv = buildCsv(result);
  const dataLines = csv.split("\n").filter((line) => /^\d{4}-\d{2},/.test(line));
  assert.equal(dataLines.length, result.primary.windows.length);
});

test("HTML exposes CSV and chart legend hooks", async () => {
  const html = await readFile(
    path.join(root, "calculators/historical-stock-market-returns/index.html"),
    "utf8"
  );
  assert.match(html, /id="chart_frequency_legend"/);
  assert.match(html, /id="chart_rolling_legend"/);
  assert.match(html, /id="download_csv"/);
});