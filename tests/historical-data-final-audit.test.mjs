import assert from "node:assert/strict";
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  cadConvertedMonthlyReturns,
  cadConvertedReturnEligibility,
  commonHistoricalCoverage,
  dollarCostAverageGrowth,
  earliestUsableCadConvertedReturnMonth,
  historicalLossProbability,
  historicalRollingReturnWindows,
  HISTORICAL_RETURN_ZERO_TOLERANCE,
  selectMonthlyReturnWindow,
  withdrawalSimulationPath,
} from "../lib/historical-data.js";
import {
  classifyDailyMonth,
  classifyWeeklyMonth,
  deriveFxAggregates,
  deriveYieldMonthly,
} from "../scripts/historical-data/lib/boc-valet.mjs";
import {
  splitAnnualCpiForCalculator,
  validateAndStampCalculatorExport,
} from "../scripts/historical-data/lib/calculator-export-build.mjs";
import {
  buildExtendedBocFxPayload,
  resolveParentDatasetPath,
  resolveStatCanFxMergePlan,
} from "../scripts/historical-data/lib/normalize.mjs";
import { deriveHistoricalAnnualFromMonthly } from "../scripts/historical-data/lib/fx-extended.mjs";
import { validateNormalizedDataset } from "../scripts/historical-data/lib/validation.mjs";
import { exportCalculatorDatasets, verifyCalculatorManifestAlignment } from "../scripts/historical-data/lib/export-calculator.mjs";
import { attachValidationStamp, payloadContentFingerprint } from "../scripts/historical-data/lib/publication-gate.mjs";
import { writeJsonAtomic } from "../scripts/historical-data/lib/io.mjs";
import {
  createHistoricalFixtureRoot,
  destroyHistoricalFixtureRoot,
  repoRoot,
} from "./helpers/historical-data-fixture.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function gappySeries() {
  return [
    { month: "2020-01", return: 0 },
    { month: "2020-02", return: 0 },
    { month: "2020-04", return: 0 },
    { month: "2020-05", return: 0 },
  ];
}

test("rolling windows skip gaps and keep continuous zero-return windows", () => {
  const windows = historicalRollingReturnWindows(gappySeries(), 2);
  assert.equal(windows.length, 2);
  assert.deepEqual(
    windows.map((row) => [row.startMonth, row.endMonth]),
    [
      ["2020-01", "2020-02"],
      ["2020-04", "2020-05"],
    ]
  );
  assert.ok(Math.abs(windows[0].totalReturn) <= HISTORICAL_RETURN_ZERO_TOLERANCE);
  assert.ok(Math.abs(windows[1].totalReturn) <= HISTORICAL_RETURN_ZERO_TOLERANCE);
  const selected = selectMonthlyReturnWindow(gappySeries(), "2020-04", "2020-05");
  assert.deepEqual(
    selected.map((row) => row.month),
    ["2020-04", "2020-05"]
  );
});

test("loss probability treats floating-point dust as zero, not a loss", () => {
  const loss = historicalLossProbability(
    [
      { month: "2020-01", return: 1e-8 },
      { month: "2020-02", return: -1e-8 },
    ],
    2
  );
  assert.equal(loss.validWindows, 1);
  assert.equal(loss.zeroReturnCount, 1);
  assert.equal(loss.lossCount, 0);
  assert.equal(loss.zeroTolerance, HISTORICAL_RETURN_ZERO_TOLERANCE);
});

test("rolling helpers still reject invalid dates, duplicates, and bad returns", () => {
  assert.throws(
    () => historicalRollingReturnWindows([{ month: "bad", return: 0 }], 1),
    /Invalid calendar month/
  );
  assert.throws(
    () =>
      historicalRollingReturnWindows(
        [
          { month: "2020-01", return: 0 },
          { month: "2020-01", return: 0 },
        ],
        1
      ),
    /duplicate/
  );
  assert.throws(
    () => historicalRollingReturnWindows([{ month: "2020-01", return: -2 }], 1),
    /no less than -1/
  );
  assert.throws(
    () => selectMonthlyReturnWindow(gappySeries(), "2020-01", "2020-05"),
    /not continuous/
  );
});

test("CAD conversion coverage requires both FX months and reports empty intersections", () => {
  const fx = {
    data: [
      { month: "2020-01", value: 1.3 },
      { month: "2020-03", value: 1.4 },
      { month: "2020-04", value: 1.5 },
    ],
  };
  const returns = [
    { month: "2020-01", return: 0.01 },
    { month: "2020-02", return: 0.01 },
    { month: "2020-03", return: 0.01 },
    { month: "2020-04", return: 0.01 },
  ];
  const converted = cadConvertedMonthlyReturns(returns, fx);
  assert.deepEqual(
    converted.map((row) => row.month),
    ["2020-04"]
  );
  assert.equal(earliestUsableCadConvertedReturnMonth(fx, "2020-01"), "2020-04");
  const eligibility = cadConvertedReturnEligibility(fx, "2020-01", returns);
  assert.equal(eligibility.firstMonth, "2020-04");
  assert.equal(eligibility.lastMonth, "2020-04");
  assert.equal(eligibility.empty, false);

  const coverage = commonHistoricalCoverage([
    { months: returns.map((row) => row.month) },
    { months: fx.data.map((row) => row.month), requiresPriorFxMonth: true },
  ]);
  assert.deepEqual(coverage.months, ["2020-04"]);
  assert.equal(coverage.firstMonth, converted[0].month);

  const gappy = commonHistoricalCoverage([
    { months: ["2020-01", "2020-02", "2020-04"] },
    { months: ["2020-01", "2020-02", "2020-04"] },
  ]);
  assert.deepEqual(gappy.gaps, ["2020-03"]);
  assert.equal(gappy.continuousSegments.length, 2);

  const empty = commonHistoricalCoverage([{ months: ["2020-01"] }, { months: ["2021-06"] }]);
  assert.equal(empty.empty, true);
  assert.deepEqual(empty.months, []);
  assert.deepEqual(empty.continuousSegments, []);
  assert.equal(empty.firstMonth, null);
  assert.equal(empty.lastMonth, null);
});

test("historical annual FX uses twelve monthly averages and December year-end", () => {
  const monthAvg = [];
  const monthEnd = [];
  for (let month = 1; month <= 12; month += 1) {
    const label = `1990-${String(month).padStart(2, "0")}`;
    monthAvg.push({
      month: label,
      value: month,
      completeness: "complete",
      sourceSegment: "statcan_10100009",
    });
    monthEnd.push({
      month: label,
      value: 10 + month,
      completeness: "complete",
      lastObservationDay: `${label}-28`,
      sourceSegment: "statcan_10100009",
    });
  }
  monthAvg.push({ month: "1991-01", value: 2, completeness: "complete", sourceSegment: "statcan_10100009" });
  monthEnd.push({
    month: "1991-12",
    value: 9.5,
    completeness: "complete",
    lastObservationDay: "1991-12-31",
    sourceSegment: "statcan_10100009",
  });
  const annual = deriveHistoricalAnnualFromMonthly(monthAvg, monthEnd);
  const y1990 = annual.yearAvg.find((row) => row.year === "1990");
  assert.ok(y1990);
  assert.equal(y1990.method, "equal_weighted_average_of_twelve_completed_monthly_averages");
  assert.equal(y1990.weighting, "equal_weight_monthly_averages");
  assert.equal(y1990.completeness, "complete");
  assert.ok(Math.abs(y1990.value - 6.5) < 1e-12);
  assert.equal(annual.yearAvg.some((row) => row.year === "1991"), false);
  const y1991End = annual.yearEnd.find((row) => row.year === "1991");
  assert.ok(y1991End);
  assert.equal(y1991End.value, 9.5);
  assert.equal(y1991End.method, "december_completed_month_end_observation");
});

test("daily month-end completeness is not implied by observation count", () => {
  const january = [];
  for (let day = 1; day <= 15; day += 1) {
    january.push({ day: `2024-01-${String(day).padStart(2, "0")}`, value: 1.3 });
  }
  const rows = [...january, { day: "2024-02-03", value: 1.31 }];
  const aggregates = deriveFxAggregates(rows);
  const janEnd = aggregates.monthEnd.find((row) => row.month === "2024-01");
  assert.notEqual(janEnd.completeness, "complete");
  assert.equal(janEnd.includeInHistoricalBacktests, false);

  const closed = deriveFxAggregates([{ day: "2024-01-31", value: 1.2 }]);
  assert.equal(closed.monthEnd[0].completeness, "complete");
  assert.equal(classifyDailyMonth({
    month: "2024-01",
    firstDay: "2024-01-02",
    lastDay: "2024-01-31",
    observationCount: 20,
    latestSeriesDay: "2024-01-31",
  }).monthEndCompleteness, "complete");
});

test("weekly yield sampling keeps closed months without treating them as returns", () => {
  const days = [
    "2024-01-04",
    "2024-01-11",
    "2024-01-18",
    "2024-01-25",
    "2024-02-01",
    "2024-02-08",
    "2024-02-15",
    "2024-02-22",
    "2024-03-07",
  ];
  const monthly = deriveYieldMonthly(
    days.map((day) => ({ day, value: 4.5 })),
    { cadence: "weekly" }
  );
  assert.equal(monthly.find((row) => row.month === "2024-01").completeness, "complete");
  assert.equal(monthly.find((row) => row.month === "2024-02").completeness, "complete");
  assert.equal(monthly.find((row) => row.month === "2024-03").completeness, "month_to_date");
  assert.equal(monthly[0].notHoldingPeriodReturn, true);
  assert.ok(Math.abs(monthly[0].value - 0.045) < 1e-12);
  assert.equal(
    classifyWeeklyMonth({
      month: "2024-01",
      lastDay: "2024-01-25",
      latestSeriesDay: "2024-03-07",
      laterMonthExists: true,
    }),
    "complete"
  );
});

test("annual CPI calculator split keeps the 2025 exception and drops ordinary partial years", () => {
  const split = splitAnnualCpiForCalculator([
    { year: "2024", index: 100, completeness: "complete_calendar_year", monthsIncluded: ["2024-01"] },
    {
      year: "2025",
      index: 110,
      completeness: "incomplete_calendar_year_official_11_month_average",
      method: "bls_2025_shutdown_faq_average_of_11_published_monthly_indexes",
      monthsIncluded: ["2025-01"],
    },
    { year: "2026", index: 112, completeness: "partial_calendar_year", monthCount: 6 },
  ]);
  assert.deepEqual(
    split.data.map((row) => row.year),
    ["2024", "2025"]
  );
  assert.equal(split.data[1].completeness, "incomplete_calendar_year_official_11_month_average");
  assert.equal(split.data[1].method, "bls_2025_shutdown_faq_average_of_11_published_monthly_indexes");
  assert.deepEqual(
    split.partialCalendarYears.map((row) => row.year),
    ["2026"]
  );
});

test("calculator export validator rejects a bad month and a return below -100%", async () => {
  const validation = await validateAndStampCalculatorExport({
    exportId: "x",
    frequency: "monthly",
    units: "decimal_total_return",
    classification: "total_return",
    coverage: { observationCount: 1 },
    data: [{ month: "bad", return: -2 }],
  });
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.some((error) => /Invalid calendar month/.test(error)));
  assert.ok(validation.errors.some((error) => /below -100%/.test(error)));
});

test("nested factor validation rejects bad months and empty data without bounding long-short factors", () => {
  const nested = validateNormalizedDataset({
    datasetId: "x",
    frequency: "monthly",
    seriesType: "factor_bundle",
    data: {
      factors: {
        SMB: [{ month: "bad", return: -2 }],
      },
    },
  });
  assert.equal(nested.ok, false);
  assert.ok(nested.errors.some((error) => /Invalid calendar month: bad/.test(error)));

  const empty = validateNormalizedDataset({
    datasetId: "x",
    frequency: "monthly",
    data: {},
  });
  assert.equal(empty.ok, false);

  const longShort = validateNormalizedDataset({
    datasetId: "x",
    frequency: "monthly",
    seriesType: "factor_bundle",
    returnType: "total_return",
    data: {
      factors: {
        SMB: [{ month: "2024-01", return: -1.5 }],
      },
    },
  });
  assert.equal(longShort.ok, true);

  const market = validateNormalizedDataset({
    datasetId: "x",
    frequency: "monthly",
    seriesType: "factor_bundle",
    data: {
      marketTotalReturn: [{ month: "2024-01", return: -2 }],
    },
  });
  assert.equal(market.ok, false);
});

test("mapped FX history failure does not fall back to a shorter series", async () => {
  const failed = resolveStatCanFxMergePlan({
    currencyCode: "USD",
    readError: new Error("zip missing"),
  });
  assert.equal(failed.action, "fail");
  const unmapped = resolveStatCanFxMergePlan({ currencyCode: "CNY" });
  assert.equal(unmapped.action, "modern_only");

  await assert.rejects(
    () =>
      buildExtendedBocFxPayload({ id: "fx-usd-cad-daily" }, [{ day: "2017-01-03", value: 1.3 }], {
        loadStatCanFxSeries: async () => {
          throw new Error("zip missing");
        },
      }),
    /Refusing to replace extended history/
  );

  let called = false;
  const modern = await buildExtendedBocFxPayload(
    { id: "fx-cny-cad-daily" },
    [{ day: "2017-01-03", value: 1.31 }],
    {
      loadStatCanFxSeries: async () => {
        called = true;
        throw new Error("should not be called");
      },
    }
  );
  assert.equal(called, false);
  assert.equal(modern.data.length, 1);
  assert.equal(modern.mixedFrequencyCanonical, undefined);
});

test("DCA sweeps accrued cash on the final tranche and rejects bad inputs", () => {
  const result = dollarCostAverageGrowth(
    [
      { month: "2020-01", return: 0 },
      { month: "2020-02", return: 0 },
      { month: "2020-03", return: 0.1 },
    ],
    {
      startingCapital: 1200,
      horizonMonths: 3,
      deploymentMonths: 2,
      deploymentTiming: "beginning",
      cashMonthlyReturn: 0.01,
    }
  );
  assert.equal(result.deploymentConvention, "sweep_final_balance");
  assert.ok(Math.abs(result.dcaTerminalWealth - 1326.6) < 1e-9);
  assert.ok(Math.abs(result.lumpTerminalWealth - 1320) < 1e-9);
  assert.equal(result.uninvestedCashEnd, 0);

  const residual = dollarCostAverageGrowth(
    [
      { month: "2020-01", return: 0 },
      { month: "2020-02", return: 0 },
      { month: "2020-03", return: 0.1 },
    ],
    {
      startingCapital: 1200,
      horizonMonths: 3,
      deploymentMonths: 2,
      cashMonthlyReturn: 0.01,
      deploymentConvention: "fixed_tranche",
    }
  );
  assert.ok(residual.uninvestedCashEnd > 0);
  assert.ok(Math.abs(residual.dcaTerminalWealth - 1326.1206) < 1e-9);

  assert.throws(
    () =>
      dollarCostAverageGrowth([{ month: "2020-01", return: 0 }], {
        horizonMonths: 1,
        deploymentMonths: 1,
        cashMonthlyReturn: -1.01,
      }),
    /no less than -1/
  );
  assert.throws(
    () =>
      dollarCostAverageGrowth([{ month: "2020-01", return: 0 }], {
        horizonMonths: 1,
        deploymentMonths: 1,
        deploymentTiming: "middle",
      }),
    /deploymentTiming/
  );
});

test("withdrawal depletion is reported at exact zero and on an immediate loss", () => {
  const exact = withdrawalSimulationPath([{ month: "2020-01", return: 0 }], 1200, 12, 1);
  assert.equal(exact.finalBalance, 0);
  assert.equal(exact.portfolioDepleted, true);
  assert.equal(exact.depletedMonth, "2020-01");
  assert.equal(exact.path[0].portfolioDepleted, true);
  assert.equal(exact.path[0].balance, 0);
  assert.equal(exact.unpaidWithdrawalsTotal, 0);

  const wiped = withdrawalSimulationPath(
    [
      { month: "2020-01", return: -1 },
      { month: "2020-02", return: 0 },
    ],
    1000,
    0.04,
    2
  );
  assert.equal(wiped.portfolioDepleted, true);
  assert.equal(wiped.depletedMonth, "2020-01");
  assert.equal(wiped.path[0].portfolioDepleted, true);
  assert.equal(wiped.path[1].portfolioDepleted, true);
  assert.equal(wiped.path[0].balance, 0);
  assert.equal(wiped.finalBalance, 0);
});

test("verification recomputes the export fingerprint instead of trusting the embedded stamp", async () => {
  const fixture = await createHistoricalFixtureRoot();
  const previous = process.env.TLM_HISTORICAL_TEST_ROOT;
  process.env.TLM_HISTORICAL_TEST_ROOT = fixture;
  try {
    const { refreshPaths, PATHS } = await import("../scripts/historical-data/lib/paths.mjs");
    refreshPaths();
    const parent = {
      datasetId: "ff-us-broad-market-monthly",
      frequency: "monthly",
      returnType: "total_return",
      seriesType: "return",
      data: [{ month: "2020-01", return: 0.01 }],
    };
    attachValidationStamp(parent);
    await writeJsonAtomic(path.join(PATHS.normalized, "ff-us-broad-market-monthly.json"), parent);

    const payload = {
      schemaVersion: 1,
      exportKind: "calculator_facing",
      exportId: "calc-ff-us-broad-market-monthly",
      parentCanonicalDatasetId: "ff-us-broad-market-monthly",
      parentContentFingerprint: parent.validation.contentFingerprint,
      nameEn: "Fixture broad market",
      category: "equities",
      frequency: "monthly",
      units: "decimal_total_return",
      currency: "USD",
      classification: "research_total_return",
      researchNotCommercial: true,
      commercialIndex: false,
      coverage: {
        firstObservation: "2020-01",
        lastObservation: "2020-01",
        lastCompletedObservation: "2020-01",
        observationCount: 1,
      },
      data: [{ month: "2020-01", return: 0.01 }],
    };
    const stamped = await validateAndStampCalculatorExport(payload);
    assert.equal(stamped.ok, true);
    const exportDir = path.join(PATHS.public, "calculator");
    await mkdir(exportDir, { recursive: true });
    const exportPath = path.join(exportDir, "calc-ff-us-broad-market-monthly.json");
    await writeJsonAtomic(exportPath, payload);
    const manifest = {
      schemaVersion: 1,
      datasets: [
        {
          exportId: payload.exportId,
          frequency: payload.frequency,
          units: payload.units,
          parentCanonicalDatasetId: payload.parentCanonicalDatasetId,
          parentContentFingerprint: payload.parentContentFingerprint,
          contentFingerprint: payload.validation.contentFingerprint,
          browserAssetPath: "assets/data/historical/calculator/calc-ff-us-broad-market-monthly.json",
          firstObservation: "2020-01",
          lastObservation: "2020-01",
          observationCount: 1,
        },
      ],
    };
    await writeJsonAtomic(path.join(PATHS.repoRoot, "assets/data/historical/calculator-manifest.json"), manifest);
    const fixtureDefinitions = [
      {
        id: "calc-ff-us-broad-market-monthly",
        parentDatasetId: "ff-us-broad-market-monthly",
        kind: "monthly_returns",
        category: "equities",
        nameEn: "Fixture broad market",
      },
    ];
    const aligned = await verifyCalculatorManifestAlignment({ definitions: fixtureDefinitions });
    assert.equal(aligned.ok, true, JSON.stringify(aligned.mismatches));

    payload.data[0].return = 0.99;
    await writeFile(exportPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    const tampered = await verifyCalculatorManifestAlignment({ definitions: fixtureDefinitions });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.mismatches[0].kind, "content_fingerprint_mismatch");
    assert.notEqual(tampered.mismatches[0].recomputed, payload.validation.contentFingerprint);
    assert.equal(payloadContentFingerprint(payload), tampered.mismatches[0].recomputed);
  } finally {
    if (previous === undefined) delete process.env.TLM_HISTORICAL_TEST_ROOT;
    else process.env.TLM_HISTORICAL_TEST_ROOT = previous;
    const { refreshPaths } = await import("../scripts/historical-data/lib/paths.mjs");
    refreshPaths();
    await destroyHistoricalFixtureRoot(fixture);
  }
});

test("a failed subset calculator export keeps unrelated manifest entries", async () => {
  const fixture = await createHistoricalFixtureRoot();
  const previous = process.env.TLM_HISTORICAL_TEST_ROOT;
  process.env.TLM_HISTORICAL_TEST_ROOT = fixture;
  try {
    const { refreshPaths, PATHS } = await import("../scripts/historical-data/lib/paths.mjs");
    refreshPaths();
    const manifestPath = path.join(PATHS.repoRoot, "assets/data/historical/calculator-manifest.json");
    await writeJsonAtomic(manifestPath, {
      schemaVersion: 1,
      datasets: [
        { exportId: "calc-keep-me", nameEn: "Keep", frequency: "monthly", units: "decimal_total_return", observationCount: 1 },
        { exportId: "calc-fx-usd-month-end", nameEn: "Old USD", frequency: "monthly", units: "cad_per_unit_foreign", observationCount: 3 },
      ],
    });
    const result = await exportCalculatorDatasets({ limitToExportIds: ["calc-fx-usd-month-end"] });
    assert.equal(result.ok, false);
    assert.ok(result.skipped.length >= 1);
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    assert.ok(manifest.datasets.some((row) => row.exportId === "calc-keep-me"));
    assert.ok(manifest.datasets.some((row) => row.exportId === "calc-fx-usd-month-end"));
  } finally {
    if (previous === undefined) delete process.env.TLM_HISTORICAL_TEST_ROOT;
    else process.env.TLM_HISTORICAL_TEST_ROOT = previous;
    const { refreshPaths } = await import("../scripts/historical-data/lib/paths.mjs");
    refreshPaths();
    await destroyHistoricalFixtureRoot(fixture);
  }
});

test("staging normalization of a derived dataset reads the staging parent", async () => {
  const fixture = await createHistoricalFixtureRoot();
  const previous = process.env.TLM_HISTORICAL_TEST_ROOT;
  process.env.TLM_HISTORICAL_TEST_ROOT = fixture;
  try {
    const { refreshPaths, PATHS } = await import("../scripts/historical-data/lib/paths.mjs");
    refreshPaths();
    await mkdir(PATHS.stagingNormalized, { recursive: true });
    const canonicalParent = path.join(PATHS.normalized, "ff-us-factors-3-monthly.json");
    const stagingParent = path.join(PATHS.stagingNormalized, "ff-us-factors-3-monthly.json");
    await writeFile(canonicalParent, '{"datasetId":"canonical"}\n', "utf8");
    await writeFile(stagingParent, '{"datasetId":"staging"}\n', "utf8");
    const resolved = await resolveParentDatasetPath("ff-us-factors-3-monthly", { staging: true });
    assert.equal(resolved, stagingParent);
    const canonical = await resolveParentDatasetPath("ff-us-factors-3-monthly", {
      staging: true,
      parentSource: "canonical",
    });
    assert.equal(canonical, canonicalParent);
  } finally {
    if (previous === undefined) delete process.env.TLM_HISTORICAL_TEST_ROOT;
    else process.env.TLM_HISTORICAL_TEST_ROOT = previous;
    const { refreshPaths } = await import("../scripts/historical-data/lib/paths.mjs");
    refreshPaths();
    await destroyHistoricalFixtureRoot(fixture);
  }
});

test("US CPI calculator label is NSA and overlap notes record both CRSP vintages", async () => {
  const { CALCULATOR_EXPORT_DEFINITIONS } = await import("../scripts/historical-data/config/calculator-exports.mjs");
  const usa = CALCULATOR_EXPORT_DEFINITIONS.find((row) => row.id === "calc-cpi-usa-monthly-index");
  assert.match(usa.nameEn, /NSA/);
  assert.doesNotMatch(usa.nameEn, /\bSA\b/);
  const overlap = JSON.parse(
    await readFile(path.join(root, "data/historical/reports/phase2c-us-factor-overlap.json"), "utf8")
  );
  assert.equal(overlap.crspDatabaseVintage.threeFactor, "October 2026");
  assert.equal(overlap.crspDatabaseVintage.fiveFactor, "September 2026");
  assert.match(overlap.note, /source revisions/);
  assert.equal(overlap.preferredLongHorizonMarketSeries, "ff-us-broad-market-monthly");
  const readme = await readFile(path.join(root, "scripts/historical-data/README.md"), "utf8");
  assert.match(readme, /not for that relative FX\/CPI calculation/);
});
