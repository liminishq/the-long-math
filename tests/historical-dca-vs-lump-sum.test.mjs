import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { dollarCostAverageGrowth } from "../lib/historical-data.js";
import { createCalcRunner } from "../calculators/historical-dca-vs-lump-sum/calc-runner.js";
import {
  buildCsv,
  computeDcaComparison,
  isLocaleMoneyInput,
  monthlyRateFromEffectiveAnnual,
  normalizeInputs,
  parseLocaleMoney,
  parseShareQuery,
  serializeShareQuery,
  simulateScenario,
  summarizeWindows,
  withCapital,
} from "../calculators/historical-dca-vs-lump-sum/engine.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cache = new Map();

async function loadExport(id) {
  if (cache.has(id)) return cache.get(id);
  const payload = JSON.parse(
    await readFile(path.join(root, "assets/data/historical/calculator", `${id}.json`), "utf8")
  );
  cache.set(id, payload);
  return payload;
}

function months(returns, start = "2020-01") {
  return returns.map((value, index) => {
    const date = new Date(Date.UTC(2020, index, 1));
    const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    return { month: start && index === 0 ? start : month, return: value };
  });
}

function syntheticEquity(rows) {
  return {
    exportId: "calc-ff-us-broad-market-monthly",
    contentFingerprint: "synthetic-equity",
    coverage: { firstObservation: rows[0].month, lastObservation: rows[rows.length - 1].month, observationCount: rows.length },
    data: rows,
  };
}

function runSynthetic(rows, options = {}) {
  const normalized = normalizeInputs({
    marketId: "ff-us-broad-market",
    currency: "USD",
    inflationAdjusted: false,
    initialCapital: options.initialCapital ?? 100,
    deploymentMonths: options.deploymentMonths ?? 2,
    evaluationMode: "custom",
    horizonMonths: options.horizonMonths ?? rows.length,
    cashMode: options.cashMode ?? "zero",
    assumedAnnualCashReturn: options.assumedAnnualCashReturn,
    periodPreset: "all",
  });
  assert.equal(normalized.ok, true, normalized.notices.join(","));
  const datasets = { equity: syntheticEquity(rows) };
  if (options.cashPayload) datasets.cash = options.cashPayload;
  if (options.fx) datasets.fx = options.fx;
  if (options.cpi) datasets.cpi = options.cpi;
  if (options.currency) normalized.inputs.currency = options.currency;
  if (options.inflationAdjusted) normalized.inputs.inflationAdjusted = true;
  if (options.cashMode) normalized.inputs.cashMode = options.cashMode;
  return computeDcaComparison(normalized.inputs, datasets);
}

test("independent 2-month deployment over 3 months matches the hand calculation", () => {
  const returns = [
    { month: "2020-01", return: 0.1 },
    { month: "2020-02", return: 0.1 },
    { month: "2020-03", return: 0.1 },
  ];
  const direct = dollarCostAverageGrowth(returns, {
    startingCapital: 100,
    horizonMonths: 3,
    deploymentMonths: 2,
    deploymentTiming: "beginning",
    deploymentConvention: "sweep_final_balance",
    cashMonthlyReturn: 0.01,
    includePath: true,
  });
  assert.ok(Math.abs(direct.lumpTerminalWealth - 133.1) < 1e-9);
  assert.ok(Math.abs(direct.dcaTerminalWealth - 127.655) < 1e-9);
  assert.equal(direct.uninvestedCashEnd, 0);
  assert.equal(direct.path[0].lumpWealth, 100);
  assert.equal(direct.path[0].dcaWealth, 100);
  assert.equal(direct.path[0].month, "2019-12");
  assert.equal(direct.path[2].deploymentCompleted, true);
  assert.equal(direct.path[2].month, "2020-02");

  const result = runSynthetic(returns, {
    initialCapital: 100,
    deploymentMonths: 2,
    horizonMonths: 3,
    cashMode: "assumed_annual",
    assumedAnnualCashReturn: Math.pow(1.01, 12) - 1,
  });
  assert.equal(result.summary.validWindowCount, 1);
  assert.ok(Math.abs(result.summary.lump.median.endingValue - 133.1) < 1e-6);
  assert.ok(Math.abs(result.summary.dca.median.endingValue - 127.655) < 1e-6);
  const scenario = simulateScenario(result, "2020-01", 100);
  assert.equal(scenario.nominalTerminalAgrees, true);
  assert.ok(Math.abs(scenario.lumpEnding - 133.1) < 1e-6);
  assert.ok(Math.abs(scenario.dcaEnding - 127.655) < 1e-6);
  assert.equal(scenario.path[0].lumpWealth, scenario.path[0].dcaWealth);
});

test("boundary cases: identical capital, flat returns, one-month deployment, scaling", () => {
  const flat = [
    { month: "2020-01", return: 0 },
    { month: "2020-02", return: 0 },
  ];
  const flatResult = runSynthetic(flat, { deploymentMonths: 2, horizonMonths: 2, initialCapital: 10000, cashMode: "zero" });
  assert.equal(flatResult.windows[0].winner, "tie");
  assert.ok(Math.abs(flatResult.summary.lump.median.endingValue - 10000) < 1e-8);
  assert.ok(Math.abs(flatResult.summary.dca.median.endingValue - 10000) < 1e-8);

  const one = dollarCostAverageGrowth(
    [{ month: "2020-01", return: 0.2 }, { month: "2020-02", return: -0.1 }],
    { startingCapital: 50, horizonMonths: 2, deploymentMonths: 1, cashMonthlyReturn: [null, null] }
  );
  assert.ok(Math.abs(one.lumpTerminalWealth - one.dcaTerminalWealth) < 1e-12);
  assert.equal(one.uninvestedCashEnd, 0);

  assert.throws(
    () => dollarCostAverageGrowth(flat, { horizonMonths: 1, deploymentMonths: 2 }),
    /cannot exceed/
  );

  const scaled = withCapital(flatResult, 25000);
  assert.ok(Math.abs(scaled.summary.lump.median.endingValue - 25000) < 1e-6);
  assert.equal(scaled.summary.lumpWins, flatResult.summary.lumpWins);
});

test("cash returns, final sweep, missing cash only when required, and a total market loss", () => {
  const rising = [
    { month: "2020-01", return: 0.05 },
    { month: "2020-02", return: -0.2 },
    { month: "2020-03", return: 0.1 },
  ];
  const positive = dollarCostAverageGrowth(rising, {
    startingCapital: 100,
    horizonMonths: 3,
    deploymentMonths: 3,
    cashMonthlyReturn: 0.02,
  });
  assert.equal(positive.uninvestedCashEnd, 0);
  assert.ok(positive.dcaTerminalWealth > 0);

  const wiped = dollarCostAverageGrowth(
    [
      { month: "2020-01", return: -1 },
      { month: "2020-02", return: 0.1 },
    ],
    { startingCapital: 80, horizonMonths: 2, deploymentMonths: 2, cashMonthlyReturn: 0 }
  );
  assert.equal(wiped.lumpTerminalWealth, 0);
  assert.ok(wiped.dcaTerminalWealth > 0);

  const exhausted = dollarCostAverageGrowth(
    [
      { month: "2020-01", return: 0 },
      { month: "2020-02", return: 0 },
      { month: "2020-03", return: 0 },
    ],
    { startingCapital: 100, horizonMonths: 3, deploymentMonths: 3, cashMonthlyReturn: -0.9 }
  );
  assert.ok(exhausted.uninvestedCashEnd === 0);

  const partialCash = dollarCostAverageGrowth(
    [
      { month: "2020-01", return: 0.01 },
      { month: "2020-02", return: 0.01 },
      { month: "2020-03", return: 0.01 },
    ],
    {
      startingCapital: 90,
      horizonMonths: 3,
      deploymentMonths: 2,
      cashMonthlyReturn: [{ month: "2020-01", return: 0.02 }, null, null],
    }
  );
  assert.equal(partialCash.uninvestedCashEnd, 0);

  assert.throws(
    () => dollarCostAverageGrowth(
      [
        { month: "2020-01", return: 0 },
        { month: "2020-02", return: 0 },
        { month: "2020-03", return: 0 },
      ],
      {
        startingCapital: 90,
        horizonMonths: 3,
        deploymentMonths: 3,
        cashMonthlyReturn: [{ month: "2020-01", return: 0.01 }, null, { month: "2020-03", return: 0 }],
      }
    ),
    /Missing cash return/
  );
});

test("extending the horizon preserves the winner when later growth is positive and can tie after a total loss", () => {
  const base = [
    { month: "2020-01", return: 0.1 },
    { month: "2020-02", return: 0.1 },
  ];
  const extended = base.concat([{ month: "2020-03", return: 0.5 }]);
  const wiped = base.concat([{ month: "2020-03", return: -1 }]);
  const short = runSynthetic(base, { deploymentMonths: 2, horizonMonths: 2, initialCapital: 100, cashMode: "zero" });
  const long = runSynthetic(extended, { deploymentMonths: 2, horizonMonths: 3, initialCapital: 100, cashMode: "zero" });
  const dead = runSynthetic(wiped, { deploymentMonths: 2, horizonMonths: 3, initialCapital: 100, cashMode: "zero" });
  assert.equal(short.windows[0].winner, "lump");
  assert.equal(long.windows[0].winner, "lump");
  const shortGap = short.windows[0].lumpUnit - short.windows[0].dcaUnit;
  const longGap = long.windows[0].lumpUnit - long.windows[0].dcaUnit;
  assert.ok(longGap > shortGap);
  const shortRatio = short.windows[0].lumpUnit / short.windows[0].dcaUnit;
  const longRatio = long.windows[0].lumpUnit / long.windows[0].dcaUnit;
  assert.ok(Math.abs(shortRatio - longRatio) < 1e-12);
  assert.equal(dead.windows[0].winner, "tie");
  assert.equal(dead.windows[0].lumpUnit, 0);
  assert.equal(dead.windows[0].dcaUnit, 0);
});

test("currency conversion keeps CAD cash in CAD and rejects the wrong cash dataset", () => {
  const equity = syntheticEquity([
    { month: "2020-01", return: 0.1 },
    { month: "2020-02", return: 0.1 },
  ]);
  const fx = {
    exportId: "calc-fx-usd-month-end",
    contentFingerprint: "synthetic-fx",
    data: [
      { month: "2019-12", value: 1.3 },
      { month: "2020-01", value: 1.3 },
      { month: "2020-02", value: 1.43 },
    ],
  };
  const cadCash = {
    exportId: "calc-libra-ca-3m-tbill-monthly",
    contentFingerprint: "synthetic-libra",
    data: [
      { month: "2020-01", return: 0.01 },
      { month: "2020-02", return: 0.01 },
    ],
  };
  const inputs = normalizeInputs({
    currency: "CAD",
    initialCapital: 100,
    deploymentMonths: 2,
    evaluationMode: "deployment_end",
    horizonMonths: 2,
    cashMode: "historical_tbill",
    periodPreset: "all",
  }).inputs;
  const result = computeDcaComparison(inputs, { equity, fx, cash: cadCash });
  assert.equal(result.ok, true);
  const cadMonth1 = (1.1) * (1.3 / 1.3) - 1;
  const cadMonth2 = (1.1) * (1.43 / 1.3) - 1;
  const hand = dollarCostAverageGrowth(
    [
      { month: "2020-01", return: cadMonth1 },
      { month: "2020-02", return: cadMonth2 },
    ],
    { startingCapital: 100, horizonMonths: 2, deploymentMonths: 2, cashMonthlyReturn: 0.01 }
  );
  assert.ok(Math.abs(result.windows[0].lumpUnit * 100 - hand.lumpTerminalWealth) < 1e-8);
  assert.ok(Math.abs(result.windows[0].dcaUnit * 100 - hand.dcaTerminalWealth) < 1e-8);
  const usdOnly = 100 * 1.1 * 1.1;
  assert.ok(Math.abs(hand.lumpTerminalWealth - usdOnly) > 1);

  const usCash = { ...cadCash, exportId: "calc-ff-us-risk-free-monthly" };
  const mismatch = computeDcaComparison(inputs, { equity, fx, cash: usCash });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.error, "cash_dataset_mismatch");

  const usdCorra = normalizeInputs({ currency: "USD", cashMode: "historical_corra" });
  assert.equal(usdCorra.inputs.cashMode, "historical_tbill");
  assert.ok(usdCorra.notices.includes("corra_unavailable_usd"));
  const forced = computeDcaComparison(
    { ...inputs, currency: "USD", cashMode: "historical_corra" },
    { equity, cash: { exportId: "calc-boc-corra-monthly-compounded-return", data: cadCash.data } }
  );
  assert.equal(forced.ok, false);
});

test("inflation endpoints, missing intermediate CPI, and unchanged winners", () => {
  const rows = [
    { month: "2020-01", return: 0.1 },
    { month: "2020-02", return: 0.0 },
    { month: "2020-03", return: 0.1 },
  ];
  const cpi = {
    exportId: "calc-cpi-usa-monthly-index",
    contentFingerprint: "synthetic-cpi",
    data: [
      { month: "2019-12", index: 100 },
      { month: "2020-01", index: 110 },
      { month: "2020-03", index: 121 },
    ],
  };
  const nominal = runSynthetic(rows, { deploymentMonths: 2, horizonMonths: 3, initialCapital: 100, cashMode: "zero" });
  const realInputs = normalizeInputs({
    initialCapital: 100,
    deploymentMonths: 2,
    evaluationMode: "custom",
    horizonMonths: 3,
    cashMode: "zero",
    inflationAdjusted: true,
  }).inputs;
  const real = computeDcaComparison(realInputs, { equity: syntheticEquity(rows), cpi });
  assert.equal(real.summary.validWindowCount, 1);
  assert.equal(real.windows[0].winner, nominal.windows[0].winner);
  const ratio = 100 / 121;
  assert.ok(Math.abs(real.windows[0].lumpUnit - nominal.windows[0].lumpUnit * ratio) < 1e-12);
  assert.ok(real.summary.lump.median.endingValue < 100 || real.windows[0].lumpUnit < 1 || real.windows[0].lumpLoss === (real.windows[0].lumpUnit < 1));
  const scenario = simulateScenario(real, "2020-01", 100);
  assert.equal(scenario.path[0].realGap, false);
  assert.equal(scenario.path[2].realGap, true);
  assert.equal(scenario.path[3].realGap, false);
  assert.equal(scenario.nominalTerminalAgrees, true);

  const missingEnd = computeDcaComparison(realInputs, {
    equity: syntheticEquity(rows),
    cpi: { ...cpi, data: cpi.data.filter((row) => row.month !== "2020-03") },
  });
  assert.equal(missingEnd.summary.validWindowCount, 0);
  assert.equal(missingEnd.summary.lumpWins, null);
  assert.notEqual(missingEnd.summary.lumpWinFrequency, 0);
});

test("statistics use the median of paired differences and do not invent a missing winner", () => {
  const windows = [
    { startMonth: "2020-01", endMonth: "2020-02", deploymentEndMonth: "2020-02", lumpUnit: 1.0, dcaUnit: 2.0, winner: "dca", lumpLoss: false, dcaLoss: false },
    { startMonth: "2020-02", endMonth: "2020-03", deploymentEndMonth: "2020-03", lumpUnit: 3.0, dcaUnit: 1.0, winner: "lump", lumpLoss: false, dcaLoss: false },
    { startMonth: "2020-03", endMonth: "2020-04", deploymentEndMonth: "2020-04", lumpUnit: 5.0, dcaUnit: 4.0, winner: "lump", lumpLoss: false, dcaLoss: false },
  ];
  const summary = summarizeWindows(windows, 10);
  assert.equal(summary.lumpWins, 2);
  assert.equal(summary.dcaWins, 1);
  assert.equal(summary.ties, 0);
  assert.ok(Math.abs(summary.lump.median.endingValue - 30) < 1e-9);
  assert.ok(Math.abs(summary.dca.median.endingValue - 20) < 1e-9);
  assert.ok(Math.abs(summary.paired.median - 10) < 1e-9);
  assert.ok(Math.abs((summary.lump.median.endingValue - summary.dca.median.endingValue) - 10) < 1e-9);
  const pairedOnly = summarizeWindows([
    { startMonth: "2020-01", endMonth: "2020-01", deploymentEndMonth: "2020-01", lumpUnit: 1, dcaUnit: 1, winner: "tie", lumpLoss: false, dcaLoss: false },
    { startMonth: "2020-02", endMonth: "2020-02", deploymentEndMonth: "2020-02", lumpUnit: 2, dcaUnit: 50, winner: "dca", lumpLoss: false, dcaLoss: false },
    { startMonth: "2020-03", endMonth: "2020-03", deploymentEndMonth: "2020-03", lumpUnit: 100, dcaUnit: 60, winner: "lump", lumpLoss: false, dcaLoss: false },
  ], 1);
  assert.ok(Math.abs(pairedOnly.paired.median - 0) < 1e-12);
  assert.notEqual(pairedOnly.paired.median, pairedOnly.lump.median.endingValue - pairedOnly.dca.median.endingValue);
  const onlyLump = summarizeWindows([
    { startMonth: "2020-01", endMonth: "2020-02", deploymentEndMonth: "2020-01", lumpUnit: 2, dcaUnit: 1, winner: "lump", lumpLoss: false, dcaLoss: true },
  ], 100);
  assert.equal(onlyLump.paired.greatestDcaAdvantage, null);
  assert.equal(onlyLump.paired.greatestLumpAdvantage.startMonth, "2020-01");
  assert.equal(onlyLump.lump.lossFrequency, 0);
  assert.equal(onlyLump.dca.lossFrequency, 1);
  const empty = summarizeWindows([], 100);
  assert.equal(empty.emptySample, true);
  assert.equal(empty.lumpWins, null);
  assert.equal(empty.lump, null);
});

test("money parsing, share URLs, and invalid horizons", () => {
  assert.equal(parseLocaleMoney("10,000.50"), 10000.5);
  assert.equal(parseLocaleMoney("10 000,50"), 10000.5);
  assert.equal(parseLocaleMoney("10\u202f000,50"), 10000.5);
  assert.equal(isLocaleMoneyInput("0"), false);
  assert.equal(isLocaleMoneyInput("-5"), false);
  assert.equal(isLocaleMoneyInput("0x10"), false);
  assert.equal(isLocaleMoneyInput("1e3"), false);
  assert.equal(parseLocaleMoney("10,00"), 10);
  assert.ok(Number.isNaN(parseLocaleMoney("1,00,000")));
  assert.ok(Number.isNaN(parseLocaleMoney("10,,00")));
  const normalized = normalizeInputs({
    initialCapital: 10000,
    deploymentMonths: 12,
    evaluationMode: "custom",
    horizonMonths: 120,
    cashMode: "assumed_annual",
    assumedAnnualCashReturn: 0.02,
    periodPreset: "custom",
    customStartMonth: "1990-01",
    customEndMonth: "2020-12",
    scenarioStartMonth: "2008-10",
    currency: "CAD",
    inflationAdjusted: true,
  });
  const query = serializeShareQuery(normalized.inputs).toString();
  const parsed = parseShareQuery(query);
  const again = normalizeInputs(parsed.raw);
  assert.equal(serializeShareQuery(again.inputs).toString(), query);
  assert.equal(again.inputs.horizonMonths, 120);
  assert.equal(again.inputs.assumedAnnualCashReturn, 0.02);
  const shorter = normalizeInputs({ deploymentMonths: 12, evaluationMode: "custom", horizonMonths: 6 });
  assert.equal(shorter.ok, false);
  assert.equal(shorter.error, "horizon_shorter_than_deployment");
  const badUrl = parseShareQuery("?capital=0&deployMonths=99&cashAnnualPct=nope&horizonMonths=3&eval=custom&deployMonths=12");
  assert.ok(badUrl.warnings.includes("invalid_capital"));
  const monthly = monthlyRateFromEffectiveAnnual(0.12);
  assert.ok(Math.abs(monthly - (Math.pow(1.12, 1 / 12) - 1)) < 1e-15);
  assert.notEqual(monthly, 0.12 / 12);
});

test("Libra and CORRA calculator exports match the corrected coverage", async () => {
  const libra = await loadExport("calc-libra-ca-3m-tbill-monthly");
  const corra = await loadExport("calc-boc-corra-monthly-compounded-return");
  assert.equal(
    libra.validation.contentFingerprint,
    "6f9c1ffd279ad41fcc20bcd988cc9b043e17226dff5aa11880f06362fb90df61"
  );
  assert.equal(
    corra.validation.contentFingerprint,
    "f2dd676a274d1b6e25de88cbdfe5e0b699fba70cf6fa1f7fd1b7393723e58e06"
  );
  const libraMonths = new Set(libra.data.map((row) => row.month));
  assert.equal(libra.data.length, 943);
  assert.equal(libraMonths.has("2024-12"), false);
  assert.equal(libraMonths.has("2025-01"), false);
  assert.equal(libraMonths.has("2024-11"), true);
  assert.equal(libraMonths.has("2025-02"), true);
  assert.equal(corra.data.length, 77);
  assert.equal(corra.coverage.lastCompletedObservation, "2026-11");
  assert.equal(corra.data.some((row) => row.month === "2026-12"), false);
  assert.notEqual(libra.validation.contentFingerprint, corra.validation.contentFingerprint);
});

async function historicalDatasets(inputs) {
  const datasets = { equity: await loadExport(inputs.currency === "CAD" || true ? "calc-ff-us-broad-market-monthly" : "calc-ff-us-broad-market-monthly") };
  if (inputs.marketId === "sp500-tr") datasets.equity = await loadExport("calc-market-index-sp500-monthly");
  if (inputs.currency === "CAD") datasets.fx = await loadExport("calc-fx-usd-month-end");
  if (inputs.inflationAdjusted) {
    datasets.cpi = await loadExport(inputs.currency === "CAD" ? "calc-cpi-canada-monthly-index" : "calc-cpi-usa-monthly-index");
  }
  if (inputs.cashMode === "historical_tbill" && inputs.deploymentMonths > 1) {
    datasets.cash = await loadExport(inputs.currency === "CAD" ? "calc-libra-ca-3m-tbill-monthly" : "calc-ff-us-risk-free-monthly");
  }
  if (inputs.cashMode === "historical_corra") datasets.cash = await loadExport("calc-boc-corra-monthly-compounded-return");
  return datasets;
}

function assertBenchmark(result, expected) {
  assert.equal(result.ok, true, result.error);
  assert.equal(result.summary.validWindowCount, expected.windows);
  assert.equal(result.summary.lumpWins, expected.lumpWins);
  assert.equal(result.summary.dcaWins, expected.dcaWins);
  assert.equal(result.summary.ties, expected.ties);
  const money = [
    [result.summary.lump.median.endingValue, expected.lumpMedian],
    [result.summary.dca.median.endingValue, expected.dcaMedian],
    [result.summary.paired.median, expected.paired],
  ];
  for (const [actual, target] of money) {
    assert.ok(Math.abs(actual - target) < 5e-4, `${actual} vs ${target}`);
  }
}

test("USD and CAD historical acceptance benchmarks", async () => {
  const cases = [
    ["A", { currency: "USD", horizonMonths: 12, cashMode: "zero", inflationAdjusted: false }, { windows: 1193, lumpWins: 876, dcaWins: 317, ties: 0, lumpMedian: 11387.1170816, dcaMedian: 10793.3591599, paired: 586.8487124 }],
    ["B", { currency: "USD", horizonMonths: 12, cashMode: "historical_tbill", inflationAdjusted: false }, { windows: 1193, lumpWins: 827, dcaWins: 366, ties: 0, lumpMedian: 11387.1170816, dcaMedian: 10943.4747313, paired: 439.4440867 }],
    ["C", { currency: "USD", horizonMonths: 120, cashMode: "zero", inflationAdjusted: false }, { windows: 1085, lumpWins: 785, dcaWins: 300, ties: 0, lumpMedian: 28900.5980347, dcaMedian: 27666.2210930, paired: 1329.8607730 }],
    ["D", { currency: "USD", horizonMonths: 120, cashMode: "historical_tbill", inflationAdjusted: false }, { windows: 1085, lumpWins: 738, dcaWins: 347, ties: 0, lumpMedian: 28900.5980347, dcaMedian: 27950.4958263, paired: 952.9052396 }],
    ["E", { currency: "CAD", horizonMonths: 12, cashMode: "zero", inflationAdjusted: false }, { windows: 898, lumpWins: 693, dcaWins: 205, ties: 0, lumpMedian: 11382.82045823, dcaMedian: 10794.77481585, paired: 621.55895539 }],
    ["F", { currency: "CAD", horizonMonths: 12, cashMode: "historical_tbill", inflationAdjusted: false }, { windows: 877, lumpWins: 605, dcaWins: 272, ties: 0, lumpMedian: 11347.76209371, dcaMedian: 11008.24317539, paired: 382.82279045 }],
    ["G", { currency: "CAD", horizonMonths: 120, cashMode: "zero", inflationAdjusted: false }, { windows: 790, lumpWins: 597, dcaWins: 193, ties: 0, lumpMedian: 33976.37635352, dcaMedian: 31967.60373272, paired: 1383.43787179 }],
    ["H", { currency: "CAD", horizonMonths: 120, cashMode: "historical_tbill", inflationAdjusted: false }, { windows: 790, lumpWins: 532, dcaWins: 258, ties: 0, lumpMedian: 33976.37635352, dcaMedian: 32696.98136584, paired: 800.75840142 }],
    ["I", { currency: "CAD", horizonMonths: 12, cashMode: "historical_tbill", inflationAdjusted: true }, { windows: 877, lumpWins: 605, dcaWins: 272, ties: 0, lumpMedian: 10973.68108681, dcaMedian: 10655.73475747, paired: 372.35063968 }],
    ["J", { currency: "CAD", horizonMonths: 120, cashMode: "historical_tbill", inflationAdjusted: true }, { windows: 790, lumpWins: 532, dcaWins: 258, ties: 0, lumpMedian: 23956.42060831, dcaMedian: 23492.64847172, paired: 566.26170549 }],
  ];
  for (const [label, spec, expected] of cases) {
    const normalized = normalizeInputs({
      marketId: "ff-us-broad-market",
      currency: spec.currency,
      inflationAdjusted: spec.inflationAdjusted,
      initialCapital: 10000,
      deploymentMonths: 12,
      evaluationMode: spec.horizonMonths === 12 ? "deployment_end" : "custom",
      horizonMonths: spec.horizonMonths,
      cashMode: spec.cashMode,
      periodPreset: "all",
    });
    const result = computeDcaComparison(normalized.inputs, await historicalDatasets(normalized.inputs));
    assertBenchmark(result, expected);
    assert.equal(result.summary.lumpWins + result.summary.dcaWins + result.summary.ties, expected.windows, label);
  }
});

test("S&P 500, CORRA, and assumed-cash configurations agree with independent arithmetic", async () => {
  const sp = await loadExport("calc-market-index-sp500-monthly");
  const rf = await loadExport("calc-ff-us-risk-free-monthly");
  const byMonth = new Map(sp.data.map((row) => [row.month, row.return]));
  const cashByMonth = new Map(rf.data.map((row) => [row.month, row.return]));
  const r0 = byMonth.get("2000-01");
  const r1 = byMonth.get("2000-02");
  const c0 = cashByMonth.get("2000-01");
  const hand = dollarCostAverageGrowth(
    [
      { month: "2000-01", return: r0 },
      { month: "2000-02", return: r1 },
    ],
    { startingCapital: 10000, horizonMonths: 2, deploymentMonths: 2, cashMonthlyReturn: [{ month: "2000-01", return: c0 }, { month: "2000-02", return: 0 }] }
  );
  const inputs = normalizeInputs({
    marketId: "sp500-tr",
    currency: "USD",
    initialCapital: 10000,
    deploymentMonths: 2,
    evaluationMode: "deployment_end",
    cashMode: "historical_tbill",
    periodPreset: "custom",
    customStartMonth: "2000-01",
    customEndMonth: "2000-02",
  }).inputs;
  const result = computeDcaComparison(inputs, { equity: sp, cash: rf });
  assert.equal(result.summary.validWindowCount, 1);
  assert.ok(Math.abs(result.windows[0].lumpUnit * 10000 - hand.lumpTerminalWealth) < 1e-6);
  assert.ok(Math.abs(result.windows[0].dcaUnit * 10000 - hand.dcaTerminalWealth) < 1e-6);
  assert.ok(result.coverage.equityFirst >= "1988-03");

  const corra = await loadExport("calc-boc-corra-monthly-compounded-return");
  const fx = await loadExport("calc-fx-usd-month-end");
  const corraInputs = normalizeInputs({
    currency: "CAD",
    initialCapital: 10000,
    deploymentMonths: 2,
    evaluationMode: "deployment_end",
    cashMode: "historical_corra",
    periodPreset: "custom",
    customStartMonth: "2021-01",
    customEndMonth: "2021-02",
  }).inputs;
  const corraResult = computeDcaComparison(corraInputs, { equity: await loadExport("calc-ff-us-broad-market-monthly"), fx, cash: corra });
  assert.equal(corraResult.ok, true);
  assert.equal(corraResult.summary.validWindowCount, 1);
  assert.equal(corraResult.fingerprints.cashDatasetId, "calc-boc-corra-monthly-compounded-return");
  assert.notEqual(corraResult.fingerprints.cashFingerprint, "unavailable");

  const assumedInputs = normalizeInputs({
    initialCapital: 100,
    deploymentMonths: 2,
    evaluationMode: "custom",
    horizonMonths: 3,
    cashMode: "assumed_annual",
    assumedAnnualCashReturn: Math.pow(1.01, 12) - 1,
  }).inputs;
  const assumed = computeDcaComparison(assumedInputs, {
    equity: syntheticEquity([
      { month: "2020-01", return: 0.1 },
      { month: "2020-02", return: 0.1 },
      { month: "2020-03", return: 0.1 },
    ]),
  });
  assert.ok(Math.abs(assumed.summary.dca.median.endingValue - 127.655) < 1e-6);
  const csv = buildCsv(assumed);
  assert.match(csv, /market_fingerprint,synthetic-equity/);
  assert.match(csv, /2020-01,2020-02,2020-03/);
  assert.equal(buildCsv({ ok: false, summary: { emptySample: true } }), null);
});

test("a completed deployment can be evaluated after the last required cash month", async () => {
  const inputs = normalizeInputs({
    currency: "CAD",
    initialCapital: 10000,
    deploymentMonths: 12,
    evaluationMode: "deployment_end",
    cashMode: "historical_tbill",
    periodPreset: "custom",
    customStartMonth: "2024-06",
    customEndMonth: "2026-10",
  }).inputs;
  const result = computeDcaComparison(inputs, await historicalDatasets(inputs));
  const starts = new Set(result.windows.map((row) => row.startMonth));
  assert.equal(starts.has("2025-02"), true);
  assert.equal(starts.has("2024-11"), false);
  assert.equal(starts.has("2024-12"), false);
  assert.equal(starts.has("2025-01"), false);
});

test("a superseded currency load cannot overwrite a restored cached result", async () => {
  const usd = normalizeInputs({
    currency: "USD",
    cashMode: "historical_tbill",
    initialCapital: 10000,
    deploymentMonths: 12,
    evaluationMode: "deployment_end",
  }).inputs;
  const cad = normalizeInputs({
    currency: "CAD",
    cashMode: "historical_tbill",
    initialCapital: 10000,
    deploymentMonths: 12,
    evaluationMode: "deployment_end",
  }).inputs;
  let releaseCad;
  const cadGate = new Promise((resolve) => {
    releaseCad = resolve;
  });
  const runner = createCalcRunner(async (inputs) => {
    const datasets = await historicalDatasets(inputs);
    if (inputs.currency === "CAD") await cadGate;
    return datasets;
  });
  const first = await runner.run(usd, {});
  assert.equal(first.stale, false);
  assert.equal(first.result.summary.validWindowCount, 1193);
  const events = [];
  let cadSettled = false;
  const late = runner.run(cad, {
    onLoading() { events.push("cad-loading"); },
  }).then((outcome) => {
    cadSettled = true;
    return outcome;
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(cadSettled, false);
  assert.equal(events.includes("cad-loading"), true);
  const restored = await runner.run({ ...usd, initialCapital: 20000 }, {
    onCacheHit() { events.push("usd-restored"); },
    onLoading() { events.push("usd-reloading"); },
  });
  assert.equal(restored.fromCache, true);
  assert.equal(restored.stale, false);
  assert.equal(events.includes("usd-restored"), true);
  assert.equal(events.includes("usd-reloading"), false);
  assert.ok(Math.abs(restored.result.summary.lump.median.endingValue - 11387.1170816 * 2) < 0.01);
  assert.equal(restored.result.summary.lumpWins, 827);
  releaseCad();
  const superseded = await late;
  assert.equal(superseded.stale, true);
});

test("dataset load failures return loadError without throwing and can recover", async () => {
  let fail = true;
  const runner = createCalcRunner(async () => {
    if (fail) throw new Error("network unavailable");
    return historicalDatasets(normalizeInputs({ deploymentMonths: 12, evaluationMode: "deployment_end" }).inputs);
  });
  const inputs = normalizeInputs({
    initialCapital: 10000,
    deploymentMonths: 12,
    evaluationMode: "deployment_end",
    cashMode: "zero",
  }).inputs;
  const failed = await runner.run(inputs, {});
  assert.equal(failed.stale, false);
  assert.equal(failed.loadError, true);
  assert.ok(failed.error);
  fail = false;
  const recovered = await runner.run(inputs, {});
  assert.equal(recovered.stale, false);
  assert.equal(recovered.loadError, undefined);
  assert.equal(recovered.result.summary.validWindowCount, 1193);
});

test("a later invalid custom date range invalidates a delayed in-flight request", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const runner = createCalcRunner(async (inputs) => {
    const datasets = await historicalDatasets(inputs);
    await gate;
    return datasets;
  });
  const valid = normalizeInputs({
    periodPreset: "custom",
    customStartMonth: "2020-01",
    customEndMonth: "2020-12",
    deploymentMonths: 2,
    evaluationMode: "deployment_end",
    cashMode: "zero",
  }).inputs;
  const slow = runner.run(valid, {});
  const invalid = normalizeInputs({
    periodPreset: "custom",
    customStartMonth: "2020-12",
    customEndMonth: "2020-01",
    deploymentMonths: 2,
    evaluationMode: "deployment_end",
    cashMode: "zero",
  });
  assert.equal(invalid.ok, false);
  runner.guard.begin();
  release();
  const superseded = await slow;
  assert.equal(superseded.stale, true);
});

test("inactive assumed cash rate does not block other cash modes", () => {
  const invalidAssumed = normalizeInputs({
    cashMode: "assumed_annual",
    assumedAnnualCashReturn: 2,
    deploymentMonths: 12,
    evaluationMode: "deployment_end",
  });
  assert.equal(invalidAssumed.ok, false);
  const zeroAfterInvalid = normalizeInputs({
    cashMode: "zero",
    assumedAnnualCashReturn: 2,
    deploymentMonths: 12,
    evaluationMode: "deployment_end",
  });
  assert.equal(zeroAfterInvalid.ok, true);
  const tbillAfterInvalid = normalizeInputs({
    cashMode: "historical_tbill",
    assumedAnnualCashReturn: 2,
    deploymentMonths: 12,
    evaluationMode: "deployment_end",
  });
  assert.equal(tbillAfterInvalid.ok, true);
});

test("share URLs stay stable for empty samples and reject loose parameters", async () => {
  assert.equal(parseLocaleMoney("10000.123"), 10000.12);
  const looseMonth = parseShareQuery("?start=2020-01abc&period=custom&eval=bogus&currency=GBP&market=nope");
  assert.ok(looseMonth.warnings.includes("invalid_start"));
  assert.ok(looseMonth.warnings.includes("invalid_eval"));
  assert.ok(looseMonth.warnings.includes("invalid_currency"));
  assert.ok(looseMonth.warnings.includes("invalid_market"));
  const emptyInputs = normalizeInputs({
    periodPreset: "custom",
    customStartMonth: "2026-01",
    customEndMonth: "2026-02",
    deploymentMonths: 12,
    evaluationMode: "deployment_end",
    cashMode: "zero",
    initialCapital: 10000,
  }).inputs;
  const empty = computeDcaComparison(emptyInputs, await historicalDatasets(emptyInputs));
  assert.equal(empty.summary.emptySample, true);
  const query = serializeShareQuery(empty.inputs).toString();
  assert.match(query, /period=custom/);
  const restored = normalizeInputs(parseShareQuery(`?${query}`).raw);
  assert.equal(restored.ok, true);
  const again = computeDcaComparison(restored.inputs, await historicalDatasets(restored.inputs));
  assert.equal(again.summary.emptySample, true);
});
