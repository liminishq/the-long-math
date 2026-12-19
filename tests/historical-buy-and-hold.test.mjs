import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addMonths, loadMonthlyReturnSeries } from "../lib/historical-data.js";
import {
  annualizedReturnFromGrowth,
  applyEndpointAdjustments,
  compoundGrowthFactor,
  endpointCurrencyConvertedGrowth,
  endpointInflationAdjustedGrowth,
  growthFactorFromAnnualized,
  HISTORICAL_RETURN_ZERO_TOLERANCE,
  intersectWindowsByDates,
  linearPercentile,
  monthLevelMapFromExport,
  rollingBuyAndHoldWindows,
  summarizeBuyAndHoldWindows,
} from "../lib/historical-buy-and-hold.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readExport(exportId) {
  const filePath = path.join(root, "assets/data/historical/calculator", `${exportId}.json`);
  return JSON.parse(await readFile(filePath, "utf8"));
}

function approx(actual, expected, tol = 1e-12, label = "") {
  const prefix = label ? `${label}: ` : "";
  assert.ok(Number.isFinite(actual), `${prefix}expected finite, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${prefix}expected ${expected}, got ${actual}`
  );
}

function monthsFrom(start, count, returns) {
  const rows = [];
  let month = start;
  for (let i = 0; i < count; i += 1) {
    rows.push({ month, return: returns[i % returns.length] });
    month = addMonths(month, 1);
  }
  return rows;
}

test("geometric compounding: positive, negative, mixed, zero, complete loss", () => {
  approx(compoundGrowthFactor([0.1, 0.1]), 1.1 * 1.1 - 1 + 1, 1e-12);
  approx(compoundGrowthFactor([{ return: 0.1 }, { return: 0.1 }]), 1.21);
  approx(compoundGrowthFactor([-0.1, -0.1]), 0.9 * 0.9);
  approx(compoundGrowthFactor([0.1, -0.1]), 1.1 * 0.9);
  approx(compoundGrowthFactor([0, 0, 0]), 1);
  approx(compoundGrowthFactor([-1, 0.5]), 0);
  approx(compoundGrowthFactor([0.05, -1, 0.2]), 0);
});

test("annualized return and complete-loss handling", () => {
  approx(annualizedReturnFromGrowth(1.21, 2), 0.1);
  approx(annualizedReturnFromGrowth(1, 10), 0);
  approx(annualizedReturnFromGrowth(0, 10), -1);
  assert.equal(annualizedReturnFromGrowth(-0.2, 5), null);
  assert.equal(growthFactorFromAnnualized(-1, 10), 0);
  approx(growthFactorFromAnnualized(0.1, 2), 1.21);
});

test("ending values scale linearly with the initial investment", () => {
  const growth = 1.5;
  const windows = rollingBuyAndHoldWindows(
    [
      { month: "2020-01", return: 0.5 },
    ],
    { windowMonths: 1 }
  );
  assert.equal(windows.length, 1);
  approx(windows[0].growthFactor, growth);
  const a = summarizeBuyAndHoldWindows(windows, { initialInvestment: 10000, holdingYears: 1 / 12 });
  const b = summarizeBuyAndHoldWindows(windows, { initialInvestment: 20000, holdingYears: 1 / 12 });
  approx(b.percentiles.median.endingValue, a.percentiles.median.endingValue * 2);
});

test("one-year window contains exactly 12 contiguous months", () => {
  const rows = monthsFrom("2000-01", 24, [0.01]);
  const windows = rollingBuyAndHoldWindows(rows, { windowMonths: 12 });
  assert.equal(windows.length, 13);
  for (const row of windows) {
    assert.equal(row.windowMonths, 12);
    const months =
      (Number(row.endMonth.slice(0, 4)) - Number(row.startMonth.slice(0, 4))) * 12 +
      (Number(row.endMonth.slice(5, 7)) - Number(row.startMonth.slice(5, 7))) +
      1;
    assert.equal(months, 12);
  }
});

test("ten-year window contains exactly 120 contiguous months", () => {
  const rows = monthsFrom("1990-01", 130, [0.005]);
  const windows = rollingBuyAndHoldWindows(rows, { windowMonths: 120 });
  assert.equal(windows.length, 11);
  assert.equal(windows[0].startMonth, "1990-01");
  assert.equal(windows[0].endMonth, "1999-12");
});

test("missing intermediate equity returns skip only the crossing windows", () => {
  const rows = [
    { month: "2020-01", return: 0.01 },
    { month: "2020-02", return: 0.01 },
    { month: "2020-04", return: 0.01 },
    { month: "2020-05", return: 0.01 },
  ];
  const windows = rollingBuyAndHoldWindows(rows, { windowMonths: 2 });
  assert.equal(windows.length, 2);
  assert.equal(windows[0].startMonth, "2020-01");
  assert.equal(windows[1].startMonth, "2020-04");
});

test("unordered or duplicate equity observations are rejected", () => {
  assert.throws(() =>
    rollingBuyAndHoldWindows(
      [
        { month: "2020-02", return: 0 },
        { month: "2020-01", return: 0 },
      ],
      { windowMonths: 1 }
    )
  );
  assert.throws(() =>
    rollingBuyAndHoldWindows(
      [
        { month: "2020-01", return: 0 },
        { month: "2020-01", return: 0.1 },
      ],
      { windowMonths: 1 }
    )
  );
});

test("windows extending outside the selected analysis period are excluded", () => {
  const rows = monthsFrom("2000-01", 24, [0.01]);
  const windows = rollingBuyAndHoldWindows(rows, {
    windowMonths: 12,
    firstIncludedReturnMonth: "2000-01",
    lastIncludedReturnMonth: "2000-12",
  });
  assert.equal(windows.length, 1);
  assert.equal(windows[0].startMonth, "2000-01");
  assert.equal(windows[0].endMonth, "2000-12");
});

test("insufficient history yields no windows rather than a partial window", () => {
  const rows = monthsFrom("2000-01", 11, [0.01]);
  const windows = rollingBuyAndHoldWindows(rows, { windowMonths: 12 });
  assert.equal(windows.length, 0);
});

test("currency conversion: unchanged, appreciating, and depreciating USD", () => {
  approx(endpointCurrencyConvertedGrowth(1.1, 1.2, 1.2), 1.1);
  approx(endpointCurrencyConvertedGrowth(1.1, 1.0, 1.25), 1.1 * 1.25);
  approx(endpointCurrencyConvertedGrowth(1.1, 1.25, 1.0), 1.1 * (1 / 1.25));
});

test("missing beginning or ending FX excludes the window; missing intermediate FX does not", () => {
  const equity = monthsFrom("2000-01", 12, [0.01]);
  const fx = new Map([
    ["1999-12", 1.5],
    ["2000-12", 1.6],
  ]);
  const windows = rollingBuyAndHoldWindows(equity, {
    windowMonths: 12,
    convertToCad: true,
    fxByMonth: fx,
  });
  assert.equal(windows.length, 1);
  approx(windows[0].growthFactor, compoundGrowthFactor(equity) * (1.6 / 1.5));

  const missingBegin = rollingBuyAndHoldWindows(equity, {
    windowMonths: 12,
    convertToCad: true,
    fxByMonth: new Map([["2000-12", 1.6]]),
  });
  assert.equal(missingBegin.length, 0);

  const missingEnd = rollingBuyAndHoldWindows(equity, {
    windowMonths: 12,
    convertToCad: true,
    fxByMonth: new Map([["1999-12", 1.5]]),
  });
  assert.equal(missingEnd.length, 0);
});

test("inflation adjustment: positive inflation, zero, and deflation", () => {
  approx(endpointInflationAdjustedGrowth(1.1, 100, 110), 1.1 * (100 / 110));
  approx(endpointInflationAdjustedGrowth(1.1, 100, 100), 1.1);
  approx(endpointInflationAdjustedGrowth(1.1, 110, 100), 1.1 * (110 / 100));
});

test("missing beginning or ending CPI excludes the window; missing intermediate CPI does not", () => {
  const equity = monthsFrom("2000-01", 12, [0.01]);
  const cpi = new Map([
    ["1999-12", 100],
    ["2000-12", 103],
  ]);
  const windows = rollingBuyAndHoldWindows(equity, {
    windowMonths: 12,
    inflationAdjust: true,
    cpiByMonth: cpi,
  });
  assert.equal(windows.length, 1);
  const missingBegin = rollingBuyAndHoldWindows(equity, {
    windowMonths: 12,
    inflationAdjust: true,
    cpiByMonth: new Map([["2000-12", 103]]),
  });
  assert.equal(missingBegin.length, 0);
  const missingEnd = rollingBuyAndHoldWindows(equity, {
    windowMonths: 12,
    inflationAdjust: true,
    cpiByMonth: new Map([["1999-12", 100]]),
  });
  assert.equal(missingEnd.length, 0);
});

test("October 2025 US CPI gap excludes endpoint windows and keeps internal windows", async () => {
  const usaCpi = await readExport("calc-cpi-usa-monthly-index");
  const cpi = monthLevelMapFromExport(usaCpi);
  assert.equal(cpi.has("2025-10"), false);
  assert.ok(cpi.has("2025-09"));
  assert.ok(cpi.has("2025-11"));

  const aroundGap = [
    { month: "2024-11", return: 0.01 },
    { month: "2024-12", return: 0.01 },
    { month: "2025-01", return: 0.01 },
    { month: "2025-02", return: 0.01 },
    { month: "2025-03", return: 0.01 },
    { month: "2025-04", return: 0.01 },
    { month: "2025-05", return: 0.01 },
    { month: "2025-06", return: 0.01 },
    { month: "2025-07", return: 0.01 },
    { month: "2025-08", return: 0.01 },
    { month: "2025-09", return: 0.01 },
    { month: "2025-10", return: 0.01 },
    { month: "2025-11", return: 0.01 },
  ];
  const endingOnGap = rollingBuyAndHoldWindows(aroundGap, {
    windowMonths: 12,
    inflationAdjust: true,
    cpiByMonth: cpi,
    firstIncludedReturnMonth: "2024-11",
    lastIncludedReturnMonth: "2025-10",
  });
  assert.equal(endingOnGap.length, 0);

  const containingGapInternally = rollingBuyAndHoldWindows(
    [
      { month: "2025-01", return: 0.01 },
      { month: "2025-02", return: 0.01 },
      { month: "2025-03", return: 0.01 },
      { month: "2025-04", return: 0.01 },
      { month: "2025-05", return: 0.01 },
      { month: "2025-06", return: 0.01 },
      { month: "2025-07", return: 0.01 },
      { month: "2025-08", return: 0.01 },
      { month: "2025-09", return: 0.01 },
      { month: "2025-10", return: 0.01 },
      { month: "2025-11", return: 0.01 },
      { month: "2025-12", return: 0.01 },
    ],
    {
      windowMonths: 12,
      inflationAdjust: true,
      cpiByMonth: new Map([
        ...cpi,
        ["2024-12", 100],
        ["2025-12", 110],
      ]),
    }
  );
  assert.equal(containingGapInternally.length, 1);
  assert.equal(containingGapInternally[0].startMonth, "2025-01");
  assert.equal(containingGapInternally[0].endMonth, "2025-12");
});

test("loss frequency: zero returns are not losses; tolerance absorbs noise", () => {
  const windows = [
    { annualizedReturn: 0.1, cumulativeReturn: 0.1, holdingYears: 1, startMonth: "a", endMonth: "b" },
    { annualizedReturn: 0, cumulativeReturn: 0, holdingYears: 1, startMonth: "c", endMonth: "d" },
    { annualizedReturn: -1e-16, cumulativeReturn: -1e-16, holdingYears: 1, startMonth: "e", endMonth: "f" },
    { annualizedReturn: -0.05, cumulativeReturn: -0.05, holdingYears: 1, startMonth: "g", endMonth: "h" },
  ];
  const summary = summarizeBuyAndHoldWindows(windows, { holdingYears: 1, annualizedThreshold: 0 });
  assert.equal(summary.validWindowCount, 4);
  assert.equal(summary.lossCount, 1);
  assert.equal(summary.zeroReturnCount, 2);
  approx(summary.lossFrequency, 0.25);
});

test("threshold shortfall: exact threshold is not a shortfall", () => {
  const windows = [
    { annualizedReturn: 0.04, cumulativeReturn: 0.04, holdingYears: 1, startMonth: "a", endMonth: "b" },
    { annualizedReturn: 0.039, cumulativeReturn: 0.039, holdingYears: 1, startMonth: "c", endMonth: "d" },
    { annualizedReturn: 0.041, cumulativeReturn: 0.041, holdingYears: 1, startMonth: "e", endMonth: "f" },
  ];
  const summary = summarizeBuyAndHoldWindows(windows, { holdingYears: 1, annualizedThreshold: 0.04 });
  assert.equal(summary.shortfallCount, 1);
  approx(summary.shortfallFrequency, 1 / 3);
});

test("percentiles use linear interpolation and derived cumulative/ending values", () => {
  const values = [1, 2, 3, 4];
  approx(linearPercentile(values, 0), 1);
  approx(linearPercentile(values, 1), 4);
  approx(linearPercentile(values, 0.5), 2.5);
  const windows = [0.0, 0.1, 0.2, 0.3].map((cagr, i) => ({
    annualizedReturn: cagr,
    cumulativeReturn: (1 + cagr) ** 2 - 1,
    holdingYears: 2,
    startMonth: `200${i}-01`,
    endMonth: `200${i}-12`,
  }));
  const summary = summarizeBuyAndHoldWindows(windows, {
    holdingYears: 2,
    initialInvestment: 10000,
  });
  const medianCagr = summary.percentiles.median.annualizedReturn;
  approx(medianCagr, 0.15);
  approx(summary.percentiles.median.cumulativeReturn, (1.15) ** 2 - 1);
  approx(summary.percentiles.median.endingValue, 10000 * 1.15 ** 2);
  assert.equal(summary.percentiles.median.startMonth, null);
  assert.equal(summary.best.startMonth, "2003-01");
  assert.equal(summary.worst.startMonth, "2000-01");
});

test("comparison intersection keeps identical paired dates and counts", () => {
  const left = [
    { startMonth: "2000-01", endMonth: "2000-12", annualizedReturn: 0.1, cumulativeReturn: 0.1, holdingYears: 1 },
    { startMonth: "2000-02", endMonth: "2001-01", annualizedReturn: 0.2, cumulativeReturn: 0.2, holdingYears: 1 },
  ];
  const right = [
    { startMonth: "2000-02", endMonth: "2001-01", annualizedReturn: 0.05, cumulativeReturn: 0.05, holdingYears: 1 },
    { startMonth: "2000-03", endMonth: "2001-02", annualizedReturn: 0.01, cumulativeReturn: 0.01, holdingYears: 1 },
  ];
  const paired = intersectWindowsByDates(left, right);
  assert.equal(paired.left.length, 1);
  assert.equal(paired.right.length, 1);
  assert.equal(paired.left[0].startMonth, paired.right[0].startMonth);
  assert.equal(paired.left[0].endMonth, paired.right[0].endMonth);
});

test("applyEndpointAdjustments refuses a window without required endpoints", () => {
  assert.equal(
    applyEndpointAdjustments(1.1, { convertToCad: true, beginningFx: 1.2, endingFx: null }),
    null
  );
  assert.equal(
    applyEndpointAdjustments(1.1, { inflationAdjust: true, beginningCpi: 100, endingCpi: null }),
    null
  );
  approx(
    applyEndpointAdjustments(1.1, {
      convertToCad: true,
      inflationAdjust: true,
      beginningFx: 1,
      endingFx: 1.1,
      beginningCpi: 100,
      endingCpi: 110,
    }),
    1.1 * 1.1 * (100 / 110)
  );
});

test("real data: US CPI map omits October 2025 and FF series is not labelled S&P 500", async () => {
  const equity = await readExport("calc-ff-us-broad-market-monthly");
  const usaCpi = await readExport("calc-cpi-usa-monthly-index");
  assert.ok(equity.researchNotCommercial);
  assert.ok((equity.usageLimitations || []).join(" ").includes("not a commercial benchmark"));
  assert.ok(usaCpi.coverage.documentedGaps.includes("2025-10"));
  const rows = loadMonthlyReturnSeries(equity);
  assert.ok(rows.length >= 12);
});
