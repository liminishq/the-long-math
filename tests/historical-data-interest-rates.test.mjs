import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deriveYieldMonthly,
  deriveYieldAnnualSummaries,
  classifyWeeklyMonth,
} from "../scripts/historical-data/lib/boc-valet.mjs";
import { parseStatCanInterestRows } from "../scripts/historical-data/lib/statcan-interest-ingest.mjs";
import { buildCalculatorExportPayload } from "../scripts/historical-data/lib/calculator-export-build.mjs";
import {
  auditCalculatorExportConfiguration,
  getCalculatorExportDefinition,
} from "../scripts/historical-data/config/calculator-exports.mjs";
import { buildYieldDerivedFromDailyRows } from "../scripts/historical-data/lib/normalize.mjs";
import { readJson } from "../scripts/historical-data/lib/io.mjs";
import path from "node:path";

test("deriveYieldMonthly converts percent to decimal and flags not a return", () => {
  const monthly = deriveYieldMonthly(
    [
      { day: "2020-01-29", value: 1.75 },
      { day: "2020-02-26", value: 1.5 },
    ],
    { cadence: "weekly" }
  );
  assert.equal(monthly[0].value, 0.0175);
  assert.equal(monthly[0].notHoldingPeriodReturn, true);
  assert.equal(monthly[0].normalizedUnits, "decimal_annualized_yield");
});

test("classifyWeeklyMonth marks historical months complete when a later month exists", () => {
  assert.equal(
    classifyWeeklyMonth({
      month: "2019-08",
      lastDay: "2019-08-28",
      latestSeriesDay: "2019-09-25",
      laterMonthExists: true,
    }),
    "complete"
  );
});

test("deriveYieldAnnualSummaries excludes incomplete years from completed aggregates", () => {
  const monthEnd = [];
  for (let m = 1; m <= 12; m += 1) {
    monthEnd.push({
      month: `2020-${String(m).padStart(2, "0")}`,
      value: 0.01 + m * 0.0001,
      completeness: "complete",
    });
  }
  monthEnd.push({
    month: "2021-01",
    value: 0.02,
    completeness: "complete",
  });
  const annual = deriveYieldAnnualSummaries(monthEnd);
  assert.equal(annual.yearAvg.length, 1);
  assert.equal(annual.yearAvg[0].year, "2020");
  assert.equal(annual.partialCalendarYears.length, 1);
  assert.equal(annual.partialCalendarYears[0].year, "2021");
});

test("StatCan 3-month T-bill monthly series retains 775 source observations", async () => {
  const parent = await readJson(
    path.join("data", "historical", "normalized", "statcan-ca-tbill-3m-yield-monthly.json")
  );
  assert.equal(parent.observationCount, 775);
});

test("StatCan interest parser rejects sentinel missing values", () => {
  const csv = [
    '"REF_DATE","GEO","DGUID","Rates","VALUE"',
    '"2020-01","Canada","x","Treasury bills: 3 month","1.25"',
    '"2020-02","Canada","x","Treasury bills: 3 month","-99.999"',
  ].join("\n");
  const rows = parseStatCanInterestRows(csv, "Treasury bills: 3 month");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].month, "2020-01");
  assert.equal(rows[0].value, 0.0125);
});

test("6-month T-bill dataset uses V80691345 not 1-year series", async () => {
  const registry = await readJson(path.join("data", "historical", "registry.json"));
  const sixM = registry.datasets.find((row) => row.id === "boc-tbill-6m-yield-daily");
  assert.ok(sixM);
  const defs = await import("../scripts/historical-data/config/datasets.mjs");
  const def = defs.getDatasetById("boc-tbill-6m-yield-daily");
  assert.equal(def.seriesId, "V80691345");
});

test("bank rate and overnight target remain separate dataset ids", async () => {
  const defs = await import("../scripts/historical-data/config/datasets.mjs");
  const overnight = defs.getDatasetById("boc-overnight-rate-daily");
  const bankMonthly = defs.getDatasetById("boc-bank-rate-monthly-historical");
  assert.notEqual(overnight.seriesId, bankMonthly.seriesId);
  assert.match(bankMonthly.frequencyNote, /not identical/i);
});

test("US 30-year mortgage weekly cadence yields complete monthly reference months", async () => {
  const parent = await readJson(
    path.join("data", "historical", "normalized", "fred-us-mortgage-30y-fixed-weekly.json")
  );
  assert.equal(parent.expectedSourceCadence, "weekly");
  assert.equal(parent.nativeSourceFrequency, "weekly");
  const monthly = parent.derived?.monthEndYield || [];
  const complete = monthly.filter((row) => row.completeness === "complete");
  const partial = monthly.filter((row) => row.completeness !== "complete");
  assert.ok(complete.length >= 650, `expected ~668 complete months, got ${complete.length}`);
  assert.equal(complete[0].month, "1971-04");
  const lastComplete = complete[complete.length - 1].month;
  assert.match(lastComplete, /^2026-(10|11)$/);
  assert.ok(partial.some((row) => row.month.startsWith("2026-12")), "Dec 2026 should be incomplete");
  const suspect = ["2024-04", "2024-07", "2024-12", "2025-04", "2025-09"];
  for (const month of suspect) {
    const row = monthly.find((r) => r.month === month);
    assert.equal(row?.completeness, "complete", `${month} should be complete after weekly fix`);
  }
});

test("FEDFUNDS export uses published monthly average classification", async () => {
  const def = getCalculatorExportDefinition("calc-fred-us-fed-funds-effective-monthly");
  assert.ok(def);
  assert.equal(def.parentDatasetId, "fred-us-fed-funds-effective-monthly");
  assert.equal(def.kind, "monthly_yield_published_average");
  const built = await buildCalculatorExportPayload(def);
  assert.ok(built.data.length > 0);
  assert.equal(built.data[0].method, "fred_published_monthly_average");
});

test("new StatCan maturity-band bond series normalize from retained zip", async () => {
  const parent = await readJson(
    path.join("data", "historical", "normalized", "statcan-ca-goc-marketable-1to3y-yield-monthly.json")
  );
  assert.ok(parent.observationCount > 900);
  assert.match(parent.nameEn, /1.?3 year/i);
});

test("interest-rate calculator export coverage includes funds-advanced mortgage lending", async () => {
  const manifest = await readJson(
    path.join("assets", "data", "historical", "calculator-manifest.json")
  );
  const ids = new Set(manifest.datasets.map((row) => row.exportId));
  assert.ok(ids.has("calc-boc-mortgage-lending-insured-variable-monthly"));
  assert.ok(ids.has("calc-statcan-ca-avg-mortgage-lending-5y-monthly"));
});

test("calculator export ids are unique and cover modern mortgage and GIC parents", async () => {
  const audit = auditCalculatorExportConfiguration();
  assert.equal(audit.ok, true, JSON.stringify(audit.problems.slice(0, 5)));
  assert.equal(audit.definitionCount, audit.uniqueCount);
  const manifest = await readJson(path.join("assets", "data", "historical", "calculator-manifest.json"));
  const byExport = new Map(manifest.datasets.map((row) => [row.exportId, row]));
  const modernParents = [
    "boc-bank-rate-daily",
    "boc-posted-mortgage-1-year-daily",
    "boc-posted-mortgage-3-year-daily",
    "boc-posted-mortgage-5-year-daily",
    "boc-posted-gic-1-year-daily",
    "boc-posted-gic-3-year-daily",
    "boc-posted-gic-5-year-daily",
  ];
  for (const parentId of modernParents) {
    const parent = await readJson(path.join("data", "historical", "normalized", `${parentId}.json`));
    assert.ok(parent.lastObservation > "2019-09", `${parentId} should extend past September 2019`);
    const monthly = getCalculatorExportDefinition(`calc-${parentId}-monthly`);
    assert.equal(monthly?.parentDatasetId, parentId);
    const manifestRow = byExport.get(monthly.id);
    assert.equal(manifestRow?.parentCanonicalDatasetId, parentId);
  }
});

test("federal funds target upper bound is at least the lower bound", async () => {
  const lower = await readJson(
    path.join("data", "historical", "normalized", "fred-us-fed-funds-target-lower-daily.json")
  );
  const upper = await readJson(
    path.join("data", "historical", "normalized", "fred-us-fed-funds-target-upper-daily.json")
  );
  assert.equal(lower.fredSeriesId, "DFEDTARL");
  assert.equal(upper.fredSeriesId, "DFEDTARU");
  const upperByDay = new Map(upper.data.map((row) => [row.day, row.value]));
  let overlaps = 0;
  for (const row of lower.data) {
    if (!upperByDay.has(row.day)) continue;
    overlaps += 1;
    assert.ok(upperByDay.get(row.day) >= row.value, row.day);
  }
  assert.ok(overlaps > 1000);
});

test("MPRIME and TB3MS are published monthly averages", async () => {
  for (const id of ["calc-fred-us-prime-monthly", "calc-fred-us-treasury-3m-yield-monthly"]) {
    const def = getCalculatorExportDefinition(id);
    assert.equal(def.kind, "monthly_yield_published_average");
    const built = await buildCalculatorExportPayload(def);
    assert.equal(built.data[0].method, "fred_published_monthly_average");
    assert.equal(built.data[0].samplingCadence, "monthly");
    assert.match(built.nameEn, /average/i);
  }
});

test("yield cadence argument must be a string and weekly history is not judged as daily", () => {
  assert.throws(() => buildYieldDerivedFromDailyRows([{ day: "2024-04-03", value: 7 }], { cadence: "weekly" }));
  const weekly = buildYieldDerivedFromDailyRows(
    [
      { day: "2024-04-03", value: 7.1 },
      { day: "2024-04-10", value: 7.2 },
      { day: "2024-04-17", value: 7.0 },
      { day: "2024-04-24", value: 7.3 },
      { day: "2024-05-01", value: 7.4 },
    ],
    "weekly"
  );
  assert.equal(weekly.monthEndYield.find((row) => row.month === "2024-04").completeness, "complete");
  assert.equal(weekly.monthEndYield[0].samplingCadence, "weekly");
  const storedAsDecimal = [
    { day: "2024-04-03", value: 0.071, originalUnits: "percent_annualized" },
    { day: "2024-04-10", value: 0.072, originalUnits: "percent_annualized" },
    { day: "2024-04-17", value: 0.07, originalUnits: "percent_annualized" },
    { day: "2024-04-24", value: 0.073, originalUnits: "percent_annualized" },
    { day: "2024-05-01", value: 0.074, originalUnits: "percent_annualized" },
  ];
  const regenerated = buildYieldDerivedFromDailyRows(
    storedAsDecimal.map((row) => ({
      day: row.day,
      value: row.originalUnits === "percent_annualized" ? row.value * 100 : row.value,
    })),
    "weekly"
  );
  const freshRows = weekly.monthEndYield.map((row) => ({
    month: row.month,
    completeness: row.completeness,
  }));
  const regeneratedRows = regenerated.monthEndYield.map((row) => ({
    month: row.month,
    completeness: row.completeness,
  }));
  assert.deepEqual(regeneratedRows, freshRows);
  for (let index = 0; index < freshRows.length; index += 1) {
    assert.ok(
      Math.abs(regenerated.monthEndYield[index].value - weekly.monthEndYield[index].value) < 1e-12
    );
  }
  const daily = buildYieldDerivedFromDailyRows([{ day: "2024-04-15", value: 5 }, { day: "2024-05-31", value: 5 }], "daily");
  assert.notEqual(daily.monthEndYield.find((row) => row.month === "2024-04").completeness, "complete");
});

test("corrected Canada 10-year benchmark matches the 25 November 2026 Valet print", async () => {
  const bond = await readJson(path.join("data", "historical", "normalized", "boc-canada-bond-10y-yield-daily.json"));
  assert.equal(bond.sourceSeriesId, "BD.CDN.10YR.DQ.YLD");
  const day = bond.data.find((row) => row.day === "2026-11-25");
  assert.equal(day.value, 0.0365);
  const statcan = await readJson(
    path.join("data", "historical", "normalized", "statcan-ca-goc-benchmark-10y-yield-monthly.json")
  );
  assert.equal(statcan.data.find((row) => row.month === "2026-11").value, 0.0365);
});

test("US 15-year mortgage monthly reference count stays at the verified coverage", async () => {
  const parent = await readJson(
    path.join("data", "historical", "normalized", "fred-us-mortgage-15y-fixed-weekly.json")
  );
  const complete = (parent.derived?.monthEndYield || []).filter((row) => row.completeness === "complete");
  assert.equal(complete.length, 424);
});

test("calculator annual yield export reads parent derived year averages", async () => {
  const def = getCalculatorExportDefinition("calc-boc-overnight-rate-daily-annual-avg-yield");
  assert.ok(def);
  const parent = await readJson(
    path.join("data", "historical", "normalized", "boc-overnight-rate-daily.json")
  );
  const built = await buildCalculatorExportPayload(def);
  assert.equal(built.units, "decimal_annualized_yield");
  assert.ok(
    built.data.length === 0 || built.data.every((row) => row.completeness === "complete_calendar_year")
  );
  if (parent.derived?.yearAverageYield?.length) {
    assert.ok(built.data.length > 0);
  }
});