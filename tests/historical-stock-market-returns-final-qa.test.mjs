import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeBuyAndHoldWindows } from "../lib/historical-buy-and-hold.js";
import { createAsyncGuard } from "../calculators/historical-stock-market-returns/async-guard.js";
import { createCalcRunner } from "../calculators/historical-stock-market-returns/calc-runner.js";
import {
  buildCsv,
  computeHistoricalReturns,
  coverageFromPayload,
  exportContentFingerprint,
  isLocaleMoneyInput,
  parseLocaleMoney,
  parseShareQuery,
  serializeShareQuery,
  shareQueryRoundTrip,
  DEFAULTS,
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

test("empty sample is not classified as no losses observed", () => {
  const summary = summarizeBuyAndHoldWindows([], { initialInvestment: 10000, holdingYears: 10 });
  assert.equal(summary.emptySample, true);
  assert.equal(summary.noLossesObserved, false);
  assert.equal(summary.lossFrequency, null);
});

test("parseLocaleMoney supports Canadian French thousands and decimal", () => {
  assert.equal(parseLocaleMoney("10 000,50"), 10000.5);
  assert.equal(parseLocaleMoney("10000"), 10000);
  assert.equal(parseLocaleMoney("10,000.50"), 10000.5);
  assert.equal(parseLocaleMoney("10,000"), 10000);
  assert.ok(Number.isNaN(parseLocaleMoney("")));
  assert.ok(!isLocaleMoneyInput("0x10"));
  assert.ok(!isLocaleMoneyInput("1 2 3"));
});

test("share threshold URL uses percentage points consistently", () => {
  const roundTrip = shareQueryRoundTrip({ ...DEFAULTS, annualizedThreshold: 0.015 });
  assert.equal(roundTrip.annualizedThreshold, 0.015);
  assert.equal(serializeShareQuery({ ...DEFAULTS, annualizedThreshold: 0.015 }).get("threshold"), "1.5");
  const params = serializeShareQuery({ ...DEFAULTS, annualizedThreshold: 0.04 });
  assert.equal(params.get("threshold"), "4");
  const restored = parseShareQuery(params);
  assert.equal(restored.annualizedThreshold, 0.04);
  const high = shareQueryRoundTrip({ ...DEFAULTS, annualizedThreshold: 1.5 });
  assert.equal(high.annualizedThreshold, 1.5);
});

test("custom 2020-2022 range limits available holding horizons", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns(
    {
      periodPreset: "custom",
      customStartMonth: "2020-01",
      customEndMonth: "2022-12",
      holdingYears: 2,
      comparison: "none",
    },
    datasets
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.availableHoldingYears, [1, 2, 3]);
  assert.equal(result.maxHoldingYears, 3);
  assert.equal(result.inputs.holdingYears, 2);
  assert.equal(result.selectedHorizonValid, true);
  const forty = computeHistoricalReturns(
    {
      periodPreset: "custom",
      customStartMonth: "2020-01",
      customEndMonth: "2022-12",
      holdingYears: 40,
      comparison: "none",
    },
    datasets
  );
  assert.equal(forty.inputs.holdingYears, 40);
  assert.equal(forty.selectedHorizonValid, false);
});

test("coverageFromPayload reads validation.contentFingerprint", async () => {
  const datasets = await loadDefaultDatasets();
  const fp = exportContentFingerprint(datasets.equity);
  assert.ok(fp);
  const coverage = coverageFromPayload(datasets.equity);
  assert.equal(coverage.contentFingerprint, fp);
});

test("CSV includes dataset fingerprints and return units", async () => {
  const datasets = await loadDefaultDatasets();
  const result = computeHistoricalReturns({ holdingYears: 10, comparison: "usd_real" }, datasets);
  const csv = buildCsv(result);
  assert.match(csv, /# equity_fingerprint=/);
  assert.match(csv, /# return_units=decimal_total_return/);
  assert.match(csv, /# threshold_percent_points=0/);
});

test("stale async calculation runner ignores superseded results", async () => {
  const guard = createAsyncGuard();
  const loads = [];
  const runner = createCalcRunner(async (inputs) => {
    loads.push(inputs.currency);
    await new Promise((r) => setTimeout(r, inputs.currency === "CAD" ? 30 : 5));
    return { equity: { data: [{ month: "2020-01", return: 0.01 }] } };
  });
  const usd = runner.run({ currency: "USD" });
  const cad = runner.run({ currency: "CAD" });
  const first = await usd;
  const second = await cad;
  assert.equal(first.stale, true);
  assert.equal(second.stale, false);
});

test("comparison stats table includes separate date columns in HTML", async () => {
  const html = await readFile(
    path.join(root, "calculators/historical-stock-market-returns/index.html"),
    "utf8"
  );
  assert.match(html, /stats_comparison_group/);
  assert.match(html, /horizon_ref_body/);
  assert.match(html, /calc-detail-wide/);
});