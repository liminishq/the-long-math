import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { access } from "node:fs/promises";
import { createCalcRunner } from "../calculators/historical-interest-rates/calc-runner.js";
import {
  buildChartGeometry,
  chartReadoutKind,
  clientPointFromUser,
  nearestPlottedIndex,
  periodAtMonthOffset,
  userPointFromClient,
} from "../calculators/historical-interest-rates/chart-model.js";
import { createRateSession } from "../calculators/historical-interest-rates/session.js";
import { publicationFamily, sourceParagraphs } from "../calculators/historical-interest-rates/source-notices.js";
import {
  INTEREST_RATE_CATALOG,
  catalogParentIds,
} from "../calculators/historical-interest-rates/rate-catalog.js";
import { INTEREST_RATE_TABLE_PUBLIC_PARENT_IDS } from "../scripts/historical-data/config/public-distribution-policy.mjs";
import { internalSeriesById, RATE_SERIES_CATALOG } from "../calculators/historical-interest-rates/rate-catalog.js";
import {
  annualExportId,
  applySeriesToggle,
  buildComparison,
  buildCsv,
  canonicalizeRange,
  comparisonIsShareable,
  differenceAvailability,
  downloadableCsv,
  encodeCsvField,
  exportIdForSeries,
  formatRateDecimal,
  formatStoredDecimalAsPercent,
  monthlyExportId,
  normalizeInputs,
  parseShareQuery,
  requiredExportIds,
  serializeShareQuery,
  seriesById,
  swapSeriesOrder,
} from "../calculators/historical-interest-rates/engine.js";

const root = path.resolve(".");

async function loadExport(exportId) {
  const filePath = path.join(root, "assets/data/historical/calculator", `${exportId}.json`);
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function datasetsForParents(parentIds, view, aggregation) {
  const out = {};
  for (const parentId of parentIds) {
    if (view === "monthly") {
      out[monthlyExportId(parentId)] = await loadExport(monthlyExportId(parentId));
    } else {
      out[annualExportId(parentId, aggregation)] = await loadExport(
        annualExportId(parentId, aggregation)
      );
    }
  }
  return out;
}

function findAnnualValue(datasets, parentId, year, aggregation) {
  const payload = datasets[annualExportId(parentId, aggregation)];
  const row = payload.data.find((r) => r.year === year);
  return row?.value ?? null;
}

test("2025 posted 5-year mortgage annual summaries match reviewed vintage", async () => {
  const parent = "boc-posted-mortgage-5-year-daily";
  const datasets = {};
  for (const agg of ["avg", "min", "max", "dec"]) {
    datasets[annualExportId(parent, agg)] = await loadExport(annualExportId(parent, agg));
  }
  const avg = findAnnualValue(datasets, parent, "2025", "avg");
  const min = findAnnualValue(datasets, parent, "2025", "min");
  const max = findAnnualValue(datasets, parent, "2025", "max");
  const dec = findAnnualValue(datasets, parent, "2025", "dec");
  assert.ok(Math.abs(avg - 0.062233333333) < 1e-9);
  assert.ok(Math.abs(min - 0.0609) < 1e-9);
  assert.ok(Math.abs(max - 0.0649) < 1e-9);
  assert.ok(Math.abs(dec - 0.0609) < 1e-9);
});

test("2025 posted 1-year GIC annual summaries match reviewed vintage", async () => {
  const parent = "boc-posted-gic-1-year-daily";
  const datasets = {};
  for (const agg of ["avg", "min", "max", "dec"]) {
    datasets[annualExportId(parent, agg)] = await loadExport(annualExportId(parent, agg));
  }
  assert.ok(Math.abs(findAnnualValue(datasets, parent, "2025", "avg") - 0.026291666667) < 1e-9);
  assert.ok(Math.abs(findAnnualValue(datasets, parent, "2025", "min") - 0.0245) < 1e-9);
  assert.ok(Math.abs(findAnnualValue(datasets, parent, "2025", "max") - 0.03) < 1e-9);
  assert.ok(Math.abs(findAnnualValue(datasets, parent, "2025", "dec") - 0.0245) < 1e-9);
});

test("November 2026 mortgage and GIC monthly levels and difference", async () => {
  const mortgage = await loadExport(monthlyExportId("boc-posted-mortgage-5-year-daily"));
  const gic = await loadExport(monthlyExportId("boc-posted-gic-1-year-daily"));
  const inputs = {
    seriesIds: ["ca-mortgage-5y-posted", "ca-gic-1y-posted"],
    view: "monthly",
    showDifference: true,
  };
  const datasets = {
    [monthlyExportId("boc-posted-mortgage-5-year-daily")]: mortgage,
    [monthlyExportId("boc-posted-gic-1-year-daily")]: gic,
  };
  const result = buildComparison(inputs, datasets);
  const row = result.rows.find((r) => r.period === "2026-11");
  assert.ok(row);
  assert.ok(Math.abs(row.cells[0].value - 0.0619) < 1e-9);
  assert.ok(Math.abs(row.cells[1].value - 0.0245) < 1e-9);
  const diff = result.difference.find((d) => d.period === "2026-11");
  assert.ok(Math.abs(diff.value - 0.0374) < 1e-9);
  assert.equal(formatRateDecimal(row.cells[0].value), "6.19");
});

test("US MPRIME 2025 monthly-average annual export", async () => {
  const datasets = {
    [annualExportId("fred-us-prime-monthly", "avg")]: await loadExport(
      annualExportId("fred-us-prime-monthly", "avg")
    ),
    [annualExportId("fred-us-prime-monthly", "dec")]: await loadExport(
      annualExportId("fred-us-prime-monthly", "dec")
    ),
  };
  assert.ok(Math.abs(findAnnualValue(datasets, "fred-us-prime-monthly", "2025", "avg") - 0.0737) < 1e-9);
  assert.ok(Math.abs(findAnnualValue(datasets, "fred-us-prime-monthly", "2025", "dec") - 0.0683) < 1e-9);
});

test("US federal funds target November 2026 lower and upper bounds", async () => {
  const lower = await loadExport(monthlyExportId("fred-us-fed-funds-target-lower-daily"));
  const upper = await loadExport(monthlyExportId("fred-us-fed-funds-target-upper-daily"));
  const l = lower.data.find((r) => r.month === "2026-11");
  const u = upper.data.find((r) => r.month === "2026-11");
  assert.ok(Math.abs(l.value - 0.0375) < 1e-9);
  assert.ok(Math.abs(u.value - 0.04) < 1e-9);
});

test("StatCan 3-month T-bill preserves November 1970 gap and omits incomplete 1970 annual avg", async () => {
  const monthly = await loadExport(monthlyExportId("statcan-ca-tbill-3m-yield-monthly"));
  const oct = monthly.data.find((r) => r.month === "1970-10");
  const nov = monthly.data.find((r) => r.month === "1970-11");
  const dec = monthly.data.find((r) => r.month === "1970-12");
  assert.ok(Math.abs(oct.value - 0.0518) < 1e-9);
  assert.equal(nov, undefined);
  assert.ok(Math.abs(dec.value - 0.0444) < 1e-9);
  const annual = await loadExport(annualExportId("statcan-ca-tbill-3m-yield-monthly", "avg"));
  assert.equal(
    annual.data.find((r) => r.year === "1970"),
    undefined,
    "1970 annual average must be omitted when the year is incomplete"
  );
});

test("share URL round trip preserves allowlisted series order", () => {
  const query = serializeShareQuery({
    seriesIds: ["ca-prime", "ca-mortgage-5y-posted"],
    view: "annual",
    aggregation: "avg",
    startPeriod: "1990",
  });
  const parsed = parseShareQuery(`?${query}`).normalized;
  assert.deepEqual(parsed.seriesIds, ["ca-prime", "ca-mortgage-5y-posted"]);
  assert.equal(parsed.view, "annual");
  assert.equal(parsed.startPeriod, "1990");
});

test("crafted blocked series id is rejected from share state", () => {
  const parsed = parseShareQuery(
    "?s=boc-canada-bond-10y-yield-daily,ca-prime"
  ).normalized;
  assert.ok(!parsed.seriesIds.includes("boc-canada-bond-10y-yield-daily"));
  assert.ok(parsed.seriesIds.includes("ca-prime"));
});

test("export id resolution uses manifest naming conventions", () => {
  const spec = seriesById("ca-tbill-3m-boc");
  assert.equal(
    exportIdForSeries(spec, "monthly", "avg"),
    "calc-boc-tbill-3m-month-end-yield"
  );
});

function parseCsvRecords(text) {
  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i += 1) {
    const char = src[i];
    if (inQuotes) {
      if (char === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (char === "\n") {
      row.push(field);
      records.push(row);
      row = [];
      field = "";
      continue;
    }
    if (char !== "\r") field += char;
  }
  if (field.length || row.length) {
    row.push(field);
    records.push(row);
  }
  return records.filter((record) => record.some((cell) => cell !== ""));
}

function dataRecords(csv) {
  return parseCsvRecords(csv).filter((record) => !String(record[0] || "").startsWith("#"));
}

test("catalog parents match the configured public rate parents", () => {
  assert.deepEqual([...catalogParentIds()].sort(), [...INTEREST_RATE_TABLE_PUBLIC_PARENT_IDS].sort());
  assert.equal(INTEREST_RATE_CATALOG.some((row) => row.parentDatasetId === "statcan-ca-savings-deposit-rate-monthly"), false);
  const savings = seriesById("ca-savings-non-chequable-posted");
  assert.equal(savings.parentDatasetId, "boc-posted-savings-daily-non-chequable");
  assert.equal(savings.seriesCode, "V80691338");
  assert.match(savings.nameEn, /non-chequable/i);
  assert.equal(savings.nameEn.replaceAll("non-chequable", "").includes("chequable"), false);
  const insured = seriesById("ca-mortgage-lending-insured-5y");
  const uninsured = seriesById("ca-mortgage-lending-uninsured-5y");
  assert.equal(insured.seriesCode, "V122667780");
  assert.equal(uninsured.seriesCode, "V122667786");
  assert.match(insured.nameEn, /5 years and over/i);
  assert.match(insured.nameFr, /5 ans et plus/);
  assert.match(uninsured.nameFr, /5 ans et plus/);
  assert.equal(seriesById("ca-prime").cadence, "weekly");
  assert.match(seriesById("ca-tbill-3m-boc").unitsEn, /not labelled as a discount basis/i);
  assert.match(seriesById("us-tbill-3m").unitsEn, /discount basis/i);
});

test("every catalog series resolves a public export in each mode", async () => {
  const manifest = JSON.parse(
    await readFile(path.join(root, "assets/data/historical/calculator-manifest.json"), "utf8")
  );
  const ids = new Set(manifest.datasets.map((row) => row.exportId));
  for (const spec of INTEREST_RATE_CATALOG) {
    const modes = [
      ["monthly", "avg"],
      ["annual", "avg"],
      ["annual", "dec"],
      ["annual", "min"],
      ["annual", "max"],
    ];
    for (const [view, aggregation] of modes) {
      const exportId = exportIdForSeries(spec, view, aggregation);
      assert.equal(ids.has(exportId), true, `${spec.id} ${exportId}`);
      await access(path.join(root, "assets/data/historical/calculator", `${exportId}.json`));
    }
  }
});

test("shared November 2026 link keeps GIC first and a difference of -3.74 points", async () => {
  const parsed = parseShareQuery(
    "?s=ca-gic-1y-posted,ca-mortgage-5y-posted&v=monthly&from=2026-11&to=2026-11&diff=1"
  ).normalized;
  assert.deepEqual(parsed.seriesIds, ["ca-gic-1y-posted", "ca-mortgage-5y-posted"]);
  assert.equal(parsed.view, "monthly");
  assert.equal(parsed.startPeriod, "2026-11");
  assert.equal(parsed.endPeriod, "2026-11");
  assert.equal(parsed.showDifference, true);
  const datasets = await datasetsForParents(
    ["boc-posted-gic-1-year-daily", "boc-posted-mortgage-5-year-daily"],
    "monthly",
    "avg"
  );
  const result = buildComparison(parsed, datasets);
  assert.deepEqual(result.rows.map((row) => row.period), ["2026-11"]);
  assert.ok(Math.abs(result.rows[0].cells[0].value - 0.0245) < 1e-9);
  assert.ok(Math.abs(result.rows[0].cells[1].value - 0.0619) < 1e-9);
  assert.ok(Math.abs(result.difference[0].value - -0.0374) < 1e-9);
  const csv = buildCsv(result, { locale: "en-CA" });
  const records = dataRecords(csv);
  assert.equal(records[0].length, records[1].length);
  assert.equal(records[1][0], "2026-11");
  assert.equal(Number(records[1][1]), 2.45);
  assert.equal(Number(records[1][2]), 6.19);
  assert.equal(Number(records[1][3]), -3.74);

  const swappedIds = swapSeriesOrder(parsed.seriesIds);
  const swapped = buildComparison({ ...parsed, seriesIds: swappedIds }, datasets);
  assert.deepEqual(swapped.series.map((row) => row.seriesId), [
    "ca-mortgage-5y-posted",
    "ca-gic-1y-posted",
  ]);
  assert.ok(Math.abs(swapped.difference[0].value - 0.0374) < 1e-9);
  const swappedCsv = buildCsv(swapped, { locale: "en-CA" });
  const swappedRecords = dataRecords(swappedCsv);
  assert.equal(swappedRecords[0].length, 4);
  assert.equal(swappedRecords[1][0], "2026-11");
  assert.equal(Number(swappedRecords[1][1]), 6.19);
  assert.equal(Number(swappedRecords[1][2]), 2.45);
  assert.equal(Number(swappedRecords[1][3]), 3.74);
  const link = parseShareQuery(`?${serializeShareQuery({ ...parsed, seriesIds: swappedIds })}`).normalized;
  assert.deepEqual(link.seriesIds, swappedIds);
  assert.equal(link.view, "monthly");
  assert.equal(link.showDifference, true);
});

test("StatCan 3-month T-bill October to December 1970 keeps the missing month", async () => {
  const datasets = await datasetsForParents(["statcan-ca-tbill-3m-yield-monthly"], "monthly", "avg");
  const result = buildComparison(
    {
      seriesIds: ["ca-tbill-3m-statcan"],
      view: "monthly",
      startPeriod: "1970-10",
      endPeriod: "1970-12",
    },
    datasets
  );
  assert.deepEqual(result.rows.map((row) => row.period).sort(), ["1970-10", "1970-11", "1970-12"]);
  const byPeriod = Object.fromEntries(result.rows.map((row) => [row.period, row.cells[0]]));
  assert.ok(Math.abs(byPeriod["1970-10"].value - 0.0518) < 1e-9);
  assert.equal(byPeriod["1970-11"].value, null);
  assert.equal(byPeriod["1970-11"].state, "missing");
  assert.ok(Math.abs(byPeriod["1970-12"].value - 0.0444) < 1e-9);
  const geometry = buildChartGeometry(result.rows);
  assert.equal(geometry.series[0].segments.length, 0);
  assert.equal(geometry.series[0].markers.length, 2);
  assert.deepEqual(
    geometry.series[0].markers.map((point) => point.period).sort(),
    ["1970-10", "1970-12"]
  );
  const csvText = buildCsv(result, { locale: "fr-CA" });
  assert.match(csvText, /Statistique Canada/);
  assert.match(csvText, /Adapté de Statistique Canada/);
  const csv = dataRecords(csvText);
  assert.equal(csv[0].length, csv[1].length);
  const periods = csv.slice(1).map((row) => row[0]).sort();
  assert.deepEqual(periods, ["1970-10", "1970-11", "1970-12"]);
  const november = csv.find((row) => row[0] === "1970-11");
  assert.equal(november[1], "");
  assert.match(csv[0][1], /bon du Trésor/i);
});

test("1975 prime history remains when the later GIC is also selected", async () => {
  const datasets = await datasetsForParents(
    ["boc-prime-rate-daily", "boc-posted-gic-1-year-daily"],
    "monthly",
    "avg"
  );
  const result = buildComparison(
    { seriesIds: ["ca-prime", "ca-gic-1y-posted"], view: "monthly" },
    datasets
  );
  const january = result.rows.find((row) => row.period === "1975-01");
  assert.ok(january);
  assert.equal(january.cells[0].state, "value");
  assert.equal(january.cells[1].state, "missing");
  assert.ok(january.cells[1].value == null);
});

test("annual extrema and mismatched conventions suppress the difference", () => {
  const prime = seriesById("ca-prime");
  const gic = seriesById("ca-gic-1y-posted");
  const mprime = seriesById("us-prime");
  assert.equal(differenceAvailability([prime, gic], "monthly", "avg").available, true);
  assert.equal(differenceAvailability([prime, mprime], "monthly", "avg").reason, "incompatible_sampling");
  assert.equal(differenceAvailability([prime, gic], "annual", "min").reason, "annual_extrema");
  assert.equal(differenceAvailability([prime], "monthly", "avg").reason, "need_exactly_two");
});

test("strict dates reject mixed formats and expand a monthly year", () => {
  const expanded = canonicalizeRange("monthly", "1975", "1975");
  assert.equal(expanded.startPeriod, "1975-01");
  assert.equal(expanded.endPeriod, "1975-12");
  assert.equal(expanded.dateError, null);
  assert.equal(canonicalizeRange("monthly", "2026-11", "2026-1").dateError, "invalid_period");
  assert.equal(canonicalizeRange("monthly", "2026-12", "2026-01").dateError, "range_order");
  assert.equal(canonicalizeRange("annual", "2026-11", "2026").dateError, "annual_requires_year");
  assert.equal(canonicalizeRange("annual", "1799", "2026").dateError, "period_out_of_limits");
  const shared = parseShareQuery("?s=ca-prime&v=monthly&from=2026&to=2026").normalized;
  assert.equal(shared.startPeriod, "2026-01");
  assert.equal(shared.endPeriod, "2026-12");
  assert.equal(shared.view, "monthly");
});

test("selection stays ordered when a filtered series is toggled", () => {
  const start = ["ca-prime", "ca-mortgage-5y-posted", "ca-gic-1y-posted"];
  const added = applySeriesToggle(start, "us-prime", true);
  assert.deepEqual(added.seriesIds, [...start, "us-prime"]);
  const blocked = applySeriesToggle(added.seriesIds, "us-treasury-10y", true);
  assert.equal(blocked.error, "max_series");
  assert.equal(blocked.seriesIds.length, 4);
  assert.ok(!blocked.seriesIds.includes("us-treasury-10y"));
  const last = applySeriesToggle(["ca-prime"], "ca-prime", false);
  assert.equal(last.error, "min_series");
  assert.deepEqual(last.seriesIds, ["ca-prime"]);
});

test("CSV encoding keeps commas, quotes, accents, gaps, and zero", () => {
  assert.equal(encodeCsvField('Fixed, 5 years and over'), '"Fixed, 5 years and over"');
  assert.equal(encodeCsvField('He said "prime"'), '"He said ""prime"""');
  assert.equal(formatStoredDecimalAsPercent(0.0619), "6.19");
  assert.equal(formatStoredDecimalAsPercent(0.0245), "2.45");
  assert.equal(formatStoredDecimalAsPercent(0.0374), "3.74");
  assert.equal(formatStoredDecimalAsPercent(-0.0374), "-3.74");
  assert.equal(formatStoredDecimalAsPercent(0), "0");
  assert.equal(formatStoredDecimalAsPercent(0.062233333333), "6.2233333333");
  const result = {
    view: "monthly",
    aggregation: "avg",
    inputs: { startPeriod: "2026-11", endPeriod: "2026-11", view: "monthly", aggregation: "avg" },
    basisLabel: { en: "Monthly", fr: "Mensuel" },
    series: [
      {
        seriesId: "ca-mortgage-5y-posted",
        spec: seriesById("ca-mortgage-5y-posted"),
      },
    ],
    difference: null,
    differenceLabels: null,
    rows: [
      {
        period: "2026-11",
        cells: [{ value: 0, state: "zero" }],
      },
      {
        period: "2026-10",
        cells: [{ value: null, state: "missing" }],
      },
    ],
  };
  const csv = buildCsv(result, { locale: "fr-CA" });
  assert.match(csv, /Méthode/);
  const records = dataRecords(csv);
  assert.equal(records[0].length, records[1].length);
  assert.equal(records[1][1], "0");
  assert.equal(records[2][1], "");
});

test("a later request wins and a failed request can be retried", async () => {
  let releaseSlow;
  const slowGate = new Promise((resolve) => {
    releaseSlow = resolve;
  });
  const runner = createCalcRunner(async (current) => {
    if (current.marker === "slow") await slowGate;
    if (current.fail) throw new Error("controlled failure");
    return {};
  });
  const first = runner.run({ seriesIds: ["ca-prime"], view: "monthly", marker: "slow" });
  const second = runner.run({ seriesIds: ["ca-gic-1y-posted"], view: "monthly", marker: "fast" });
  const secondResult = await second;
  assert.equal(secondResult.stale, false);
  assert.equal(secondResult.result.series[0].seriesId, "ca-gic-1y-posted");
  releaseSlow();
  const firstResult = await first;
  assert.equal(firstResult.stale, true);
  await assert.rejects(
    runner.run({ seriesIds: ["ca-prime"], view: "monthly", fail: true }),
    /controlled failure/
  );
  const retried = await runner.run({ seriesIds: ["ca-prime"], view: "monthly", marker: "retry" });
  assert.equal(retried.stale, false);
  assert.equal(retried.result.series[0].seriesId, "ca-prime");
});

test("a single selected period stays on the chart", () => {
  const geometry = buildChartGeometry([
    { period: "2026-11", cells: [{ value: 0.0619, state: "value" }] },
  ]);
  assert.equal(geometry.singlePeriod, true);
  assert.equal(geometry.series[0].markers.length, 1);
  assert.equal(geometry.series[0].markers[0].x, 0.5);
  assert.equal(geometry.series[0].segments.length, 0);
});

test("letterboxed chart coordinates follow the plotted month", () => {
  const viewBox = { x: 0, y: 0, width: 800, height: 240 };
  const viewport = { width: 1088, height: 220 };
  const plotLeft = 52;
  const plotRight = 800 - 16;
  const count = 623;
  const first = clientPointFromUser(plotLeft, 20, viewBox, viewport);
  const last = clientPointFromUser(plotRight, 20, viewBox, viewport);
  assert.equal(Math.round(first.x), 225);
  assert.equal(Math.round(last.x), 896);

  function naiveIndex(clientX) {
    const x = (clientX / viewport.width) * viewBox.width;
    let nearest = 0;
    let best = Infinity;
    for (let index = 0; index < count; index += 1) {
      const px = plotLeft + (index / (count - 1)) * (plotRight - plotLeft);
      const dist = Math.abs(px - x);
      if (dist < best) {
        best = dist;
        nearest = index;
      }
    }
    return nearest;
  }

  assert.equal(periodAtMonthOffset(1975, 1, naiveIndex(first.x)), "1983-01");
  assert.equal(periodAtMonthOffset(1975, 1, naiveIndex(last.x)), "2018-01");
  const fixedFirst = nearestPlottedIndex(userPointFromClient(first.x, first.y, viewBox, viewport).x, plotLeft, plotRight, count);
  const fixedLast = nearestPlottedIndex(userPointFromClient(last.x, last.y, viewBox, viewport).x, plotLeft, plotRight, count);
  assert.equal(periodAtMonthOffset(1975, 1, fixedFirst), "1975-01");
  assert.equal(periodAtMonthOffset(1975, 1, fixedLast), "2026-11");
  assert.equal(nearestPlottedIndex(0, plotLeft, plotRight, 1), 0);
  assert.equal(chartReadoutKind({ state: "missing", value: null }), "missing");
  assert.equal(chartReadoutKind({ state: "failed", value: null, fetchMissing: true }), "failed");
});

function syntheticMonths(pairs) {
  return {
    ok: true,
    data: pairs.map(([month, value]) => ({ month, value, completeness: "complete" })),
  };
}

test("invalid bounds stay visible and a late response cannot republish", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const session = createRateSession(async () => {
    await gate;
    return {
      [monthlyExportId(seriesById("ca-gic-1y-posted").parentDatasetId)]: syntheticMonths([["2026-11", 0.0245]]),
      [monthlyExportId(seriesById("ca-mortgage-5y-posted").parentDatasetId)]: syntheticMonths([["2026-11", 0.0619]]),
    };
  });
  const first = session.commit({
    seriesIds: ["ca-gic-1y-posted", "ca-mortgage-5y-posted"],
    view: "monthly",
    startPeriod: "2026-11",
    endPeriod: "2026-11",
    showDifference: true,
    rangeMode: "custom",
  });
  const second = session.commit({
    rangeMode: "custom",
    startPeriod: "2026-13",
    endPeriod: "2026-11",
  });
  assert.equal((await second).reason, "invalid-input");
  release();
  assert.equal((await first).reason, "stale");
  assert.equal(session.downloadable, null);
  assert.equal(session.inputs.startPeriod, "2026-13");
  assert.equal(session.inputs.endPeriod, "2026-11");
  assert.equal(normalizeInputs(session.inputs).dateError, "invalid_period");
  assert.equal(serializeShareQuery(session.inputs), null);
  assert.equal(comparisonIsShareable(session.inputs), false);
  const chartToggle = await session.commit({ showChart: false });
  assert.equal(chartToggle.reason, "invalid-input");
  assert.equal(session.inputs.startPeriod, "2026-13");
  assert.equal(session.inputs.endPeriod, "2026-11");
});

test("a delayed failure does not replace a reversed range", async () => {
  let rejectLoad;
  const session = createRateSession(
    () =>
      new Promise((_, reject) => {
        rejectLoad = reject;
      })
  );
  const first = session.commit({
    seriesIds: ["ca-gic-1y-posted", "ca-mortgage-5y-posted"],
    view: "monthly",
    startPeriod: "2026-11",
    endPeriod: "2026-11",
    showDifference: true,
  });
  const second = session.commit({
    rangeMode: "custom",
    startPeriod: "2026-12",
    endPeriod: "2026-11",
  });
  rejectLoad(new Error("503"));
  assert.equal((await first).reason, "stale");
  assert.equal((await second).reason, "invalid-input");
  assert.equal(session.inputs.dateError, "range_order");
  assert.equal(session.inputs.startPeriod, "2026-12");
  assert.equal(session.inputs.endPeriod, "2026-11");
  assert.equal(session.downloadable, null);
});

test("custom range stays open when the first bound is 1990, 2000, or 2010", () => {
  for (const year of ["1990", "2000", "2010"]) {
    const manual = normalizeInputs({
      view: "monthly",
      rangeMode: "custom",
      startPeriod: year,
      endPeriod: null,
    });
    assert.equal(manual.rangeMode, "custom");
    assert.equal(manual.startPeriod, `${year}-01`);
    const reloaded = parseShareQuery(`?${serializeShareQuery(manual)}`).normalized;
    assert.equal(reloaded.rangeMode, "custom");
    const preset = normalizeInputs({
      view: "monthly",
      rangeMode: year,
      startPeriod: `${year}-01`,
      endPeriod: null,
    });
    assert.equal(preset.rangeMode, year);
    const fromUrl = parseShareQuery(`?s=ca-prime&v=monthly&from=${year}-01`).normalized;
    assert.equal(fromUrl.rangeMode, year);
  }
});

test("a failed series disables CSV until retry, and a historical gap stays exportable", async () => {
  const gicId = monthlyExportId(seriesById("ca-gic-1y-posted").parentDatasetId);
  const mortgageId = monthlyExportId(seriesById("ca-mortgage-5y-posted").parentDatasetId);
  let failMortgage = true;
  const session = createRateSession(async () => ({
    [gicId]: syntheticMonths([["2026-11", 0.0245]]),
    [mortgageId]: failMortgage ? { error: true, message: "503" } : syntheticMonths([["2026-11", 0.0619]]),
  }));
  const failed = await session.commit({
    seriesIds: ["ca-gic-1y-posted", "ca-mortgage-5y-posted"],
    view: "monthly",
    startPeriod: "2026-11",
    endPeriod: "2026-11",
    showDifference: true,
    rangeMode: "custom",
  });
  assert.equal(failed.reason, "series-failed");
  assert.equal(failed.downloadable, null);
  assert.equal(downloadableCsv(failed.result), null);
  assert.equal(failed.result.rows[0].cells[0].value, 0.0245);
  assert.equal(failed.result.rows[0].cells[1].state, "failed");
  failMortgage = false;
  const recovered = await session.commit({});
  assert.match(downloadableCsv(recovered.result), /2026-11,2\.45,6\.19,-3\.74/);
  const swapped = await session.commit({
    seriesIds: ["ca-mortgage-5y-posted", "ca-gic-1y-posted"],
  });
  assert.match(downloadableCsv(swapped.result), /2026-11,6\.19,2\.45,3\.74/);

  const statcanId = monthlyExportId(seriesById("ca-tbill-3m-statcan").parentDatasetId);
  const statcan = JSON.parse(await readFile(path.join(root, "assets/data/historical/calculator", `${statcanId}.json`), "utf8"));
  const gap = await createRateSession(async () => ({ [statcanId]: statcan })).commit({
    seriesIds: ["ca-tbill-3m-statcan"],
    view: "monthly",
    startPeriod: "1970-10",
    endPeriod: "1970-12",
    rangeMode: "custom",
  });
  const csv = downloadableCsv(gap.result);
  assert.match(csv, /1970-10,5\.18/);
  assert.match(csv, /1970-11,/);
  assert.match(csv, /1970-12,4\.44/);
  const geometry = buildChartGeometry(gap.result.rows);
  assert.equal(geometry.series[0].segments.length, 0);
  assert.equal(geometry.series[0].markers.length, 2);
});

test("source warnings and citations survive order, locale, and CSV", () => {
  const prime = { seriesId: "ca-prime", spec: seriesById("ca-prime") };
  const savings = { seriesId: "ca-savings-non-chequable-posted", spec: seriesById("ca-savings-non-chequable-posted") };
  const text = (series, locale) => sourceParagraphs({ series, rows: [] }, locale).map((row) => row.text).join("\n");
  for (const locale of ["en", "fr"]) {
    assert.match(text([prime, savings], locale), /V80691338/);
    assert.match(text([savings, prime], locale), /V80691338/);
  }
  const mprime = sourceParagraphs({ series: [{ seriesId: "us-prime", spec: seriesById("us-prime") }], rows: [] }, "en")
    .map((row) => row.text)
    .join("\n");
  const tbill = sourceParagraphs({ series: [{ seriesId: "us-tbill-3m", spec: seriesById("us-tbill-3m") }], rows: [] }, "en")
    .map((row) => row.text)
    .join("\n");
  assert.match(mprime, /Board of Governors of the Federal Reserve System \(US\), Bank Prime Loan Rate \[MPRIME\], retrieved from FRED/);
  assert.match(tbill, /3-Month Treasury Bill Secondary Market Rate, Discount Basis \[TB3MS\], retrieved from FRED/);
  const only15 = sourceParagraphs(
    { series: [{ seriesId: "us-mortgage-15y", spec: internalSeriesById("us-mortgage-15y") }], rows: [] },
    "en"
  )
    .map((row) => row.text)
    .join("\n");
  const only30 = sourceParagraphs(
    { series: [{ seriesId: "us-mortgage-30y", spec: internalSeriesById("us-mortgage-30y") }], rows: [] },
    "en"
  )
    .map((row) => row.text)
    .join("\n");
  assert.match(only15, /\[MORTGAGE15US\]/);
  assert.doesNotMatch(only15, /\[MORTGAGE30US\]/);
  assert.match(only30, /\[MORTGAGE30US\]/);
  assert.doesNotMatch(only30, /\[MORTGAGE15US\]/);
  const freddie = publicationFamily("freddie_pmms");
  assert.deepEqual(freddie.allowedUses, []);
  assert.equal(freddie.channels.page, "withheld_pending_clarification");
  assert.equal(freddie.channels.json, "withheld_pending_clarification");
  assert.equal(freddie.channels.csv, "withheld_pending_clarification");
  assert.equal(freddie.editorialChoice, "reversible");
  assert.equal(seriesById("us-mortgage-15y"), null);
  assert.equal(seriesById("us-mortgage-30y"), null);
  assert.equal(RATE_SERIES_CATALOG.some((row) => row.id === "us-mortgage-15y" || row.id === "us-mortgage-30y"), false);

  const statcan = seriesById("ca-tbill-3m-statcan");
  const notice = sourceParagraphs(
    {
      series: [{ seriesId: "ca-tbill-3m-statcan", spec: statcan }],
      rows: [
        { period: "1970-12", cells: [{ value: 0.0444, state: "value" }] },
        { period: "1970-11", cells: [{ value: null, state: "missing" }] },
        { period: "1970-10", cells: [{ value: 0.0518, state: "value" }] },
      ],
      inputs: { startPeriod: "1960-01", endPeriod: "1970-12" },
    },
    "en"
  )
    .map((row) => row.text)
    .join("\n");
  assert.match(notice, /vector v122531/);
  assert.match(notice, /reference period 1970-10 – 1970-12/);
  assert.match(notice, /Adapted from Statistics Canada, Table 10-10-0122-01/);
  assert.match(notice, /requested range is a separate note/);

  const comparison = buildComparison(
    {
      seriesIds: ["ca-prime", "ca-savings-non-chequable-posted"],
      view: "monthly",
      startPeriod: "2026-11",
      endPeriod: "2026-11",
    },
    {
      [monthlyExportId(seriesById("ca-prime").parentDatasetId)]: syntheticMonths([["2026-11", 0.047]]),
      [monthlyExportId(seriesById("ca-savings-non-chequable-posted").parentDatasetId)]: syntheticMonths([["2026-11", 0.01]]),
    }
  );
  assert.match(buildCsv(comparison), /V80691338/);
  const fredCsv = buildCsv(
    buildComparison(
      { seriesIds: ["us-prime"], view: "monthly", startPeriod: "2026-11", endPeriod: "2026-11" },
      { [monthlyExportId(seriesById("us-prime").parentDatasetId)]: syntheticMonths([["2026-11", 0.07]]) }
    )
  );
  assert.match(fredCsv, /Board of Governors of the Federal Reserve System \(US\), Bank Prime Loan Rate \[MPRIME\], retrieved from FRED/);
});

test("stale Freddie Mac links keep the other series and do not request the withheld files", async () => {
  const mixed = parseShareQuery(
    "?s=us-prime,us-mortgage-30y&v=monthly&from=2026-11&to=2026-11&diff=1"
  ).normalized;
  assert.deepEqual(mixed.seriesIds, ["us-prime"]);
  assert.deepEqual(mixed.withheldSeriesIds, ["us-mortgage-30y"]);
  assert.equal(mixed.showDifference, false);
  assert.equal(
    requiredExportIds(mixed).some((id) => id.includes("fred-us-mortgage")),
    false
  );
  const mixedDatasets = await datasetsForParents(["fred-us-prime-monthly"], "monthly", "avg");
  const mixedResult = buildComparison(mixed, mixedDatasets);
  assert.deepEqual(mixedResult.series.map((row) => row.seriesId), ["us-prime"]);
  assert.equal(mixedResult.difference, null);
  const mixedCsv = downloadableCsv(mixedResult);
  assert.ok(mixedCsv);
  assert.match(mixedCsv, /# Order: us-prime/);
  assert.match(mixedCsv, /period,US prime/);
  assert.match(mixedCsv, /2026-11,/);
  assert.doesNotMatch(mixedCsv, /MORTGAGE30US|MORTGAGE15US/);

  const only = parseShareQuery("?s=us-mortgage-15y,MORTGAGE30US&v=monthly&diff=1").normalized;
  assert.deepEqual(only.seriesIds, []);
  assert.deepEqual(only.withheldSeriesIds, ["us-mortgage-15y", "us-mortgage-30y"]);
  assert.equal(comparisonIsShareable(only), false);
  assert.deepEqual(requiredExportIds(only), []);
  let loads = 0;
  const session = createRateSession(async () => {
    loads += 1;
    return {};
  });
  session.seed(only);
  const settled = await session.commit({});
  assert.equal(settled.reason, "series-unavailable");
  assert.equal(loads, 0);
  assert.deepEqual(settled.inputs.seriesIds, []);
});

test("PMMS recovery starts with only the series the reader checks", () => {
  for (const alias of ["us-mortgage-30y", "MORTGAGE15US", "fred-us-mortgage-30y-fixed-weekly"]) {
    const stale = parseShareQuery(`?s=${alias}&v=monthly&diff=1`).normalized;
    assert.deepEqual(stale.seriesIds, []);
    assert.deepEqual(requiredExportIds(stale), []);
    const selected = applySeriesToggle(stale.seriesIds, "us-prime", true);
    assert.deepEqual(selected, { seriesIds: ["us-prime"], error: null });
    const next = normalizeInputs({ ...stale, seriesIds: selected.seriesIds, withheldSeriesIds: [] });
    assert.deepEqual(requiredExportIds(next), [monthlyExportId("fred-us-prime-monthly")]);
    assert.equal(next.showDifference, false);
    assert.equal(applySeriesToggle(next.seriesIds, "us-prime", false).error, "min_series");
  }
  assert.deepEqual(parseShareQuery("").normalized.seriesIds,
    ["ca-prime", "ca-mortgage-5y-posted", "ca-gic-1y-posted"]);
});

test("a withheld series in a shared link cannot create a different spread", () => {
  const query = "?s=us-fed-target-upper,us-mortgage-30y,us-fed-target-lower&v=monthly&diff=1";
  const stale = parseShareQuery(query).normalized;
  const ids = ["us-fed-target-upper", "us-fed-target-lower"];
  assert.deepEqual(stale.seriesIds, ids);
  assert.deepEqual(stale.withheldSeriesIds, ["us-mortgage-30y"]);
  const data = Object.fromEntries(ids.map((id, index) => [
    monthlyExportId(seriesById(id).parentDatasetId),
    syntheticMonths([["2026-11", index === 0 ? 0.04 : 0.0375]]),
  ]));
  const result = buildComparison(stale, data);
  assert.equal(result.difference, null);
  assert.match(downloadableCsv(result), /^2026-11,4,3[.]75\r?$/m);
  const cleanLink = serializeShareQuery(stale);
  assert.equal(new URLSearchParams(cleanLink).has("diff"), false);
  assert.equal(parseShareQuery(cleanLink).normalized.showDifference, false);

  // Choosing the spread explicitly and sharing a valid pair must still work.
  const enabled = { ...stale, showDifference: true };
  const restored = parseShareQuery(serializeShareQuery(enabled)).normalized;
  for (const state of [enabled, restored]) {
    assert.ok(Math.abs(buildComparison(state, data).difference[0].value - 0.0025) < 1e-12);
  }
});

test("the United States preset still builds a downloadable comparison", async () => {
  const { PRESETS } = await import("../calculators/historical-interest-rates/rate-catalog.js");
  const preset = PRESETS.find((row) => row.id === "united-states");
  assert.deepEqual(preset.seriesIds, ["us-prime", "us-fed-effective", "us-treasury-10y"]);
  const parents = preset.seriesIds.map((id) => seriesById(id).parentDatasetId);
  const datasets = await datasetsForParents(parents, "monthly", "avg");
  const result = buildComparison(
    {
      seriesIds: preset.seriesIds,
      view: "monthly",
      startPeriod: "2026-11",
      endPeriod: "2026-11",
    },
    datasets
  );
  assert.deepEqual(result.series.map((row) => row.seriesId), preset.seriesIds);
  const csv = downloadableCsv(result);
  assert.ok(csv);
  assert.match(csv, /^period,/m);
  assert.match(csv, /2026-11,/);
  assert.doesNotMatch(csv, /MORTGAGE15US|MORTGAGE30US/);
});

test("private Freddie Mac parents remain readable and are absent from public copies", async () => {
  for (const parentId of ["fred-us-mortgage-15y-fixed-weekly", "fred-us-mortgage-30y-fixed-weekly"]) {
    const parent = JSON.parse(
      await readFile(path.join(root, "data/historical/normalized", `${parentId}.json`), "utf8")
    );
    assert.equal(parent.datasetId || parent.id, parentId);
    assert.ok(Array.isArray(parent.data) && parent.data.length > 0);
    assert.equal(typeof parent.data[parent.data.length - 1].value, "number");
    await assert.rejects(access(path.join(root, "assets/data/historical", `${parentId}.json`)));
  }
  for (const exportId of [
    "calc-fred-us-mortgage-15y-fixed-weekly-monthly",
    "calc-fred-us-mortgage-15y-fixed-weekly-annual-avg-yield",
    "calc-fred-us-mortgage-15y-fixed-weekly-year-end-yield",
    "calc-fred-us-mortgage-15y-fixed-weekly-annual-min-yield",
    "calc-fred-us-mortgage-15y-fixed-weekly-annual-max-yield",
    "calc-fred-us-mortgage-30y-fixed-weekly-monthly",
    "calc-fred-us-mortgage-30y-fixed-weekly-annual-avg-yield",
    "calc-fred-us-mortgage-30y-fixed-weekly-year-end-yield",
    "calc-fred-us-mortgage-30y-fixed-weekly-annual-min-yield",
    "calc-fred-us-mortgage-30y-fixed-weekly-annual-max-yield",
  ]) {
    await assert.rejects(access(path.join(root, "assets/data/historical/calculator", `${exportId}.json`)));
  }
});