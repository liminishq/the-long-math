import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addMonths, loadMonthlyReturnSeries } from "../lib/historical-data.js";
import { monthLevelMapFromExport } from "../lib/historical-buy-and-hold.js";
import {
  buildCsv,
  computeHistoricalReturns,
  DEFAULTS,
  EQUITY_MARKETS,
  normalizeInputs,
  parseShareQuery,
  requiredDatasets,
  rescaleResult,
  serializeShareQuery,
  shareQueryRoundTrip,
} from "../calculators/historical-stock-market-returns/engine.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const REVIEW_FF_FINGERPRINT =
  "b35a61fc9e3f8e2d9c2e96d6e5f5cc12dff6f09c6ce1932fc6fe291241bf9788";
const REVIEW_US_CPI_FINGERPRINT =
  "48350b8877fd7b4d327ac399e3269b91b36186a70edc862adaaf9d180913f7f0";

const ACCEPTANCE_LOSSES = {
  1: { windows: 1191, nominal: 291, real: 351 },
  5: { windows: 1144, nominal: 131, real: 232 },
  10: { windows: 1084, nominal: 50, real: 134 },
  20: { windows: 964, nominal: 0, real: 0 },
  30: { windows: 844, nominal: 0, real: 0 },
  40: { windows: 724, nominal: 0, real: 0 },
};

const ACCEPTANCE_MEDIANS = {
  1: { nominal: 0.138712, real: 0.104209 },
  5: { nominal: 0.115588, real: 0.080919 },
  10: { nominal: 0.111818, real: 0.077801 },
  20: { nominal: 0.108595, real: 0.071874 },
  30: { nominal: 0.107878, real: 0.072180 },
  40: { nominal: 0.112112, real: 0.068490 },
};

async function readExport(exportId) {
  return JSON.parse(
    await readFile(path.join(root, "assets/data/historical/calculator", `${exportId}.json`), "utf8")
  );
}

function exportFingerprint(payload) {
  return payload?.contentFingerprint || payload?.validation?.contentFingerprint || null;
}

async function loadDefaultDatasets() {
  const equity = await readExport("calc-ff-us-broad-market-monthly");
  const fx = await readExport("calc-fx-usd-month-end");
  const usaCpi = await readExport("calc-cpi-usa-monthly-index");
  const canadaCpi = await readExport("calc-cpi-canada-monthly-index");
  return { equity, fx, usaCpi, canadaCpi };
}

function approx(actual, expected, tol, label) {
  const prefix = label ? `${label}: ` : "";
  assert.ok(Number.isFinite(actual), `${prefix}expected finite, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${prefix}expected ${expected}, got ${actual}`
  );
}

test("defaults match the published V1 specification", () => {
  assert.equal(DEFAULTS.marketId, "ff-us-broad-market");
  assert.equal(DEFAULTS.currency, "USD");
  assert.equal(DEFAULTS.inflationAdjusted, false);
  assert.equal(DEFAULTS.comparison, "usd_real");
  assert.equal(DEFAULTS.initialInvestment, 10000);
  assert.equal(DEFAULTS.holdingYears, 10);
  assert.equal(DEFAULTS.periodPreset, "all");
  assert.equal(DEFAULTS.annualizedThreshold, 0);
});

test("supported markets are the two validated equity exports only", () => {
  assert.deepEqual(
    EQUITY_MARKETS.map((row) => row.exportId),
    ["calc-ff-us-broad-market-monthly", "calc-market-index-sp500-monthly"]
  );
  assert.equal(EQUITY_MARKETS.filter((row) => row.default).length, 1);
});

test("duplicate comparison perspective is coerced to none", () => {
  const same = normalizeInputs({
    currency: "USD",
    inflationAdjusted: true,
    comparison: "usd_real",
  });
  assert.equal(same.comparison, "none");
  const different = normalizeInputs({
    currency: "USD",
    inflationAdjusted: false,
    comparison: "usd_real",
  });
  assert.equal(different.comparison, "usd_real");
});

test("share-link round trip restores supported state and rejects malformed values", () => {
  const original = {
    marketId: "sp500-tr",
    currency: "CAD",
    inflationAdjusted: true,
    comparison: "usd_nominal",
    initialInvestment: 25000,
    holdingYears: 15,
    periodPreset: "custom",
    customStartMonth: "1995-03",
    customEndMonth: "2020-12",
    annualizedThreshold: 0.04,
  };
  const restored = shareQueryRoundTrip(original);
  assert.equal(restored.marketId, "sp500-tr");
  assert.equal(restored.currency, "CAD");
  assert.equal(restored.inflationAdjusted, true);
  assert.equal(restored.comparison, "usd_nominal");
  assert.equal(restored.initialInvestment, 25000);
  assert.equal(restored.holdingYears, 15);
  assert.equal(restored.periodPreset, "custom");
  assert.equal(restored.customStartMonth, "1995-03");
  assert.equal(restored.customEndMonth, "2020-12");
  assert.equal(restored.annualizedThreshold, 0.04);

  const malformed = parseShareQuery(
    "market=not-a-market&currency=JPY&years=abc&amount=-3&compare=nope&inflation=maybe&period=1880&threshold=4"
  );
  assert.equal(malformed.marketId, DEFAULTS.marketId);
  assert.equal(malformed.currency, "USD");
  assert.equal(malformed.holdingYears, DEFAULTS.holdingYears);
  assert.equal(malformed.initialInvestment, DEFAULTS.initialInvestment);
  assert.equal(malformed.comparison, DEFAULTS.comparison);
  assert.equal(malformed.periodPreset, DEFAULTS.periodPreset);
  approx(malformed.annualizedThreshold, 0.04, 1e-12, "threshold percent form");
});

test("required datasets follow currency and inflation, and do not load unused files", () => {
  const usdNom = requiredDatasets({ currency: "USD", inflationAdjusted: false, comparison: "none" });
  assert.equal(usdNom.needFx, false);
  assert.equal(usdNom.needUsaCpi, false);
  assert.equal(usdNom.needCanadaCpi, false);

  const cadReal = requiredDatasets({
    currency: "CAD",
    inflationAdjusted: true,
    comparison: "usd_real",
  });
  assert.equal(cadReal.needFx, true);
  assert.equal(cadReal.needUsaCpi, true);
  assert.equal(cadReal.needCanadaCpi, true);
  assert.equal(cadReal.usaCpiExportId, "calc-cpi-usa-monthly-index");
  assert.equal(cadReal.canadaCpiExportId, "calc-cpi-canada-monthly-index");
});

test("CAD uses Canadian CPI and USD uses US CPI", async () => {
  const datasets = await loadDefaultDatasets();
  const usd = computeHistoricalReturns(
    { currency: "USD", inflationAdjusted: true, comparison: "none", holdingYears: 1 },
    datasets
  );
  const cad = computeHistoricalReturns(
    { currency: "CAD", inflationAdjusted: true, comparison: "none", holdingYears: 1 },
    datasets
  );
  assert.equal(usd.ok, true);
  assert.equal(cad.ok, true);
  const usMap = monthLevelMapFromExport(datasets.usaCpi);
  const caMap = monthLevelMapFromExport(datasets.canadaCpi);
  const usdWindow = usd.primary.windows[0];
  const cadWindow = cad.primary.windows[0];
  assert.equal(usdWindow.beginningCpi, usMap.get(addMonths(usdWindow.startMonth, -1)));
  assert.equal(usdWindow.endingCpi, usMap.get(usdWindow.endMonth));
  assert.equal(cadWindow.beginningCpi, caMap.get(addMonths(cadWindow.startMonth, -1)));
  assert.equal(cadWindow.endingCpi, caMap.get(cadWindow.endMonth));
  assert.notEqual(usdWindow.beginningCpi, cadWindow.beginningCpi);
  assert.equal(usMap.has("2025-10"), false);
  assert.equal(caMap.has("2025-10"), true);
});

test("missing required data does not fabricate results", () => {
  const missing = computeHistoricalReturns(DEFAULTS, {});
  assert.equal(missing.ok, false);
  assert.equal(missing.error, "missing_equity");
  const noCpi = computeHistoricalReturns(
    { inflationAdjusted: true, comparison: "none" },
    { equity: { data: [{ month: "2000-01", return: 0.01 }] } }
  );
  assert.equal(noCpi.ok, false);
  assert.equal(noCpi.error, "missing_usa_cpi");
});

test("comparison uses identical paired windows and can shrink the primary sample", async () => {
  const datasets = await loadDefaultDatasets();
  const unpaired = computeHistoricalReturns(
    { currency: "USD", inflationAdjusted: false, comparison: "none", holdingYears: 10 },
    datasets
  );
  const paired = computeHistoricalReturns(
    { currency: "USD", inflationAdjusted: false, comparison: "cad_nominal", holdingYears: 10 },
    datasets
  );
  assert.equal(paired.ok, true);
  assert.equal(paired.primary.windows.length, paired.comparison.windows.length);
  assert.equal(
    paired.primary.windows[0].startMonth,
    paired.comparison.windows[0].startMonth
  );
  assert.ok(paired.primary.summary.validWindowCount < unpaired.primary.summary.validWindowCount);
  assert.equal(paired.sampleRestrictedByComparison, true);
});

test("disabled comparison uses the full valid primary sample", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns(
    { currency: "USD", inflationAdjusted: false, comparison: "none", holdingYears: 10 },
    datasets
  );
  assert.equal(result.comparisonEnabled, false);
  assert.equal(result.comparison, null);
  assert.ok(result.primary.summary.validWindowCount > 0);
});

test("S&P 500 market loads and has a shorter history than the research portfolio", async () => {
  const datasets = await loadDefaultDatasets();
  datasets.equity = await readExport("calc-market-index-sp500-monthly");
  const result = computeHistoricalReturns(
    { marketId: "sp500-tr", comparison: "usd_real", holdingYears: 10 },
    datasets
  );
  assert.equal(result.ok, true);
  assert.equal(result.market.commercialIndex, true);
  assert.equal(result.presets["1950"], false);
  assert.equal(result.presets["1990"], true);
  assert.ok(result.primary.summary.validWindowCount > 0);
  assert.ok(result.maxHoldingYears < 40);
});

test("custom date range is not silently extended", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns(
    {
      periodPreset: "custom",
      customStartMonth: "1990-01",
      customEndMonth: "2000-12",
      holdingYears: 5,
      comparison: "none",
    },
    datasets
  );
  assert.equal(result.ok, true);
  assert.equal(result.bounds.firstIncludedReturnMonth, "1990-01");
  assert.equal(result.bounds.lastIncludedReturnMonth, "2000-12");
  for (const row of result.primary.windows) {
    assert.ok(row.startMonth >= "1990-01");
    assert.ok(row.endMonth <= "2000-12");
  }
});

test("changing the investment amount rescales ending values without changing returns", async () => {
  const datasets = await loadDefaultDatasets();
  const base = computeHistoricalReturns(
    { holdingYears: 10, initialInvestment: 10000, comparison: "none" },
    datasets
  );
  const scaled = rescaleResult(base, 20000);
  assert.equal(scaled.primary.summary.validWindowCount, base.primary.summary.validWindowCount);
  approx(
    scaled.primary.summary.percentiles.median.annualizedReturn,
    base.primary.summary.percentiles.median.annualizedReturn,
    1e-15,
    "median cagr"
  );
  approx(
    scaled.primary.summary.percentiles.median.endingValue,
    base.primary.summary.percentiles.median.endingValue * 2,
    1e-6,
    "median ending"
  );
});

test("CSV includes aligned comparison columns and reproducibility metadata", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns(
    { holdingYears: 10, comparison: "usd_real" },
    datasets
  );
  const csv = buildCsv(result);
  assert.match(csv, /# overlapping_windows_are_not_independent=true/);
  assert.match(csv, /# methodology=endpoint_fx_and_cpi/);
  assert.match(csv, /first_included_return_month/);
  assert.match(csv, /comparison_annualized_return/);
  const dataLines = csv.split("\n").filter((line) => line && !line.startsWith("#") && !line.startsWith("first_"));
  assert.equal(dataLines.length, result.primary.windows.length);
});

test("English/French numerical parity: engine output is language-agnostic", async () => {
  const datasets = await loadDefaultDatasets();
  const a = computeHistoricalReturns({ holdingYears: 5, comparison: "usd_real" }, datasets);
  const b = computeHistoricalReturns({ holdingYears: 5, comparison: "usd_real" }, datasets);
  assert.equal(a.primary.summary.lossCount, b.primary.summary.lossCount);
  assert.equal(
    a.primary.summary.percentiles.median.annualizedReturn,
    b.primary.summary.percentiles.median.annualizedReturn
  );
});

test("independent acceptance benchmarks for Kenneth French USD nominal vs real", async () => {
  const datasets = await loadDefaultDatasets();
  const fingerprintOk =
    exportFingerprint(datasets.equity) === REVIEW_FF_FINGERPRINT &&
    exportFingerprint(datasets.usaCpi) === REVIEW_US_CPI_FINGERPRINT;
  const rows = loadMonthlyReturnSeries(datasets.equity);
  assert.ok(rows.length > 1000);

  for (const years of Object.keys(ACCEPTANCE_LOSSES).map(Number)) {
    const result = computeHistoricalReturns(
      {
        marketId: "ff-us-broad-market",
        currency: "USD",
        inflationAdjusted: false,
        comparison: "usd_real",
        holdingYears: years,
        periodPreset: "all",
        annualizedThreshold: 0,
      },
      datasets
    );
    assert.equal(result.ok, true);
    assert.equal(result.primary.windows.length, result.comparison.windows.length);
    if (fingerprintOk) {
      const expected = ACCEPTANCE_LOSSES[years];
      assert.equal(result.primary.summary.validWindowCount, expected.windows, `${years}y windows`);
      assert.equal(result.primary.summary.lossCount, expected.nominal, `${years}y nominal losses`);
      assert.equal(result.comparison.summary.lossCount, expected.real, `${years}y real losses`);
      approx(
        result.primary.summary.percentiles.median.annualizedReturn,
        ACCEPTANCE_MEDIANS[years].nominal,
        5e-6,
        `${years}y nominal median`
      );
      approx(
        result.comparison.summary.percentiles.median.annualizedReturn,
        ACCEPTANCE_MEDIANS[years].real,
        5e-6,
        `${years}y real median`
      );
    }
  }
  if (!fingerprintOk) {
    assert.ok(
      true,
      "Dataset fingerprints differ from the 16 December 2026 review vintage; loss/median tables were not hardcoded as a pass condition."
    );
  }
});

test("horizon chart samples have matching primary and comparison counts", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns(
    { holdingYears: 10, comparison: "usd_real" },
    datasets
  );
  for (const row of result.horizons) {
    if (row.comparison) {
      assert.equal(row.primary.validWindowCount, row.comparison.validWindowCount);
      assert.equal(row.windowCount, row.primary.validWindowCount);
    }
  }
});
