import { deriveFxAggregates } from "./boc-valet.mjs";
import { statcanSourceMeta } from "./statcan-fx-ingest.mjs";

export const BOC_VALET_MODERN_START_DAY = "2017-01-03";

function monthFromDay(day) {
  return day.slice(0, 7);
}

function calendarMonths(year) {
  return Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`);
}

/**
 * Completed annual averages require twelve completed monthly averages.
 * Year-end requires only a completed December month-end observation.
 */
export function deriveHistoricalAnnualFromMonthly(monthAvgRows, monthEndRows) {
  const avgByMonth = new Map(monthAvgRows.map((row) => [row.month, row]));
  const endByMonth = new Map(monthEndRows.map((row) => [row.month, row]));
  const years = new Set([
    ...monthAvgRows.map((row) => row.month.slice(0, 4)),
    ...monthEndRows.map((row) => row.month.slice(0, 4)),
  ]);
  const yearAvg = [];
  const yearEnd = [];

  for (const year of [...years].sort()) {
    const months = calendarMonths(year);
    const averages = months.map((month) => avgByMonth.get(month)).filter(Boolean);
    const completeAverages = months.every((month) => {
      const row = avgByMonth.get(month);
      return row && row.completeness === "complete" && Number.isFinite(row.value);
    });
    if (completeAverages) {
      const values = months.map((month) => avgByMonth.get(month).value);
      const sourceSegment = averages[0]?.sourceSegment ?? null;
      yearAvg.push({
        year,
        value: values.reduce((sum, value) => sum + value, 0) / 12,
        observationCount: 12,
        firstObservationDay: `${year}-01-01`,
        lastObservationDay: `${year}-12-31`,
        completeness: "complete",
        orientation: "CAD_per_unit_foreign",
        includeInHistoricalBacktests: true,
        aggregateKind: "completed_annual_average",
        method: "equal_weighted_average_of_twelve_completed_monthly_averages",
        weighting: "equal_weight_monthly_averages",
        methodologyNote:
          "Equally weighted average of twelve completed monthly average observations. Not a daily-observation mean.",
        sourceSegment,
        monthsIncluded: months,
      });
    }

    const december = endByMonth.get(`${year}-12`);
    if (december && december.completeness === "complete" && Number.isFinite(december.value)) {
      yearEnd.push({
        year,
        value: december.value,
        observationCount: 1,
        firstObservationDay: december.lastObservationDay ?? december.firstObservationDay ?? null,
        lastObservationDay: december.lastObservationDay ?? december.firstObservationDay ?? null,
        completeness: "complete",
        orientation: "CAD_per_unit_foreign",
        includeInHistoricalBacktests: true,
        aggregateKind: "completed_year_end",
        method: "december_completed_month_end_observation",
        methodologyNote:
          "Year-end rate is the completed December month-end observation. Twelve monthly observations are not required.",
        sourceSegment: december.sourceSegment ?? null,
        sourceMonth: december.month,
      });
    }
  }

  return { yearAvg, yearEnd };
}

function mergeAnnualRows(historicalRows, modernRows) {
  const byYear = new Map(historicalRows.map((row) => [row.year, row]));
  for (const modern of modernRows) {
    const historical = byYear.get(modern.year);
    if (!historical) {
      byYear.set(modern.year, modern);
      continue;
    }
    if (modern.completeness === "complete") {
      byYear.set(modern.year, modern);
      continue;
    }
    if (historical.completeness === "complete") continue;
    byYear.set(modern.year, modern);
  }
  return [...byYear.values()].sort((a, b) => (a.year < b.year ? -1 : 1));
}

/**
 * Merge StatCan monthly history with BoC Valet daily observations.
 * Modern segment (from first BoC day in dataset) wins for overlapping calendar months.
 */
export function mergeStatCanWithBocDaily(statcanSeries, bocDailyRows, options = {}) {
  const modernStartDay = options.modernStartDay || BOC_VALET_MODERN_START_DAY;
  const currencyCode = options.currencyCode || "USD";

  const bocRows = bocDailyRows
    .map((row) => ({
      day: row.day,
      value: row.value,
      sourceSegment: "bank_of_canada_valet",
      observationKind: "indicative_spot_daily",
      originalFrequency: "daily",
    }))
    .sort((a, b) => (a.day < b.day ? -1 : 1));

  const firstBocDay = bocRows.length ? bocRows[0].day : modernStartDay;
  const transitionMonth = monthFromDay(firstBocDay);

  const historicalDailyFromMonthEnd = (statcanSeries.monthEnd || []).map((row) => {
    const [y, m] = row.month.split("-").map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    return {
      day: `${row.month}-${String(lastDay).padStart(2, "0")}`,
      value: row.value,
      sourceSegment: "statcan_10100009",
      observationKind: "closing_spot_month_end",
      originalFrequency: "monthly",
      statcanMonth: row.month,
    };
  });

  const bocMonths = new Set(bocRows.map((row) => monthFromDay(row.day)));
  const historicalDaily = historicalDailyFromMonthEnd.filter(
    (row) => !bocMonths.has(row.statcanMonth) && row.statcanMonth < transitionMonth
  );

  const daily = [...historicalDaily, ...bocRows].sort((a, b) => (a.day < b.day ? -1 : 1));

  const bocDerived = deriveFxAggregates(bocRows);

  const monthAvgByMonth = new Map();
  const monthEndByMonth = new Map();

  for (const row of statcanSeries.monthlyAvg || []) {
    if (row.month >= transitionMonth) continue;
    monthAvgByMonth.set(row.month, {
      month: row.month,
      value: row.value,
      observationCount: 1,
      firstObservationDay: `${row.month}-01`,
      lastObservationDay: `${row.month}-28`,
      completeness: "complete",
      orientation: "CAD_per_unit_foreign",
      includeInHistoricalBacktests: true,
      aggregateKind: "completed_monthly_average",
      method: "statcan_noon_spot_monthly_average",
      sourceSegment: "statcan_10100009",
    });
  }

  for (const row of statcanSeries.monthEnd || []) {
    if (row.month >= transitionMonth) continue;
    if (bocMonths.has(row.month)) continue;
    const lastDay = historicalDailyFromMonthEnd.find((d) => d.statcanMonth === row.month)?.day;
    monthEndByMonth.set(row.month, {
      month: row.month,
      value: row.value,
      observationCount: 1,
      firstObservationDay: lastDay,
      lastObservationDay: lastDay,
      completeness: "complete",
      orientation: "CAD_per_unit_foreign",
      includeInHistoricalBacktests: true,
      aggregateKind: "completed_month_end",
      method: "statcan_closing_spot_last_day_of_month",
      sourceSegment: "statcan_10100009",
    });
  }

  const mergedMonthAvg = [...monthAvgByMonth.values(), ...bocDerived.monthAvg].sort((a, b) =>
    a.month < b.month ? -1 : 1
  );
  const mergedMonthEnd = [...monthEndByMonth.values(), ...bocDerived.monthEnd].sort((a, b) =>
    a.month < b.month ? -1 : 1
  );

  const historicalAnnual = deriveHistoricalAnnualFromMonthly(
    [...monthAvgByMonth.values()],
    [...monthEndByMonth.values()]
  );
  const mergedYearAvg = mergeAnnualRows(historicalAnnual.yearAvg, bocDerived.yearAvg);
  const mergedYearEnd = mergeAnnualRows(historicalAnnual.yearEnd, bocDerived.yearEnd);

  const sourceHistory = [
    {
      segment: "statcan_10100009",
      ...statcanSourceMeta(),
      currencyCode,
      coverageThrough: statcanSeries.monthlyAvg?.at(-1)?.month ?? null,
    },
    {
      segment: "bank_of_canada_valet",
      organization: "Bank of Canada",
      url: "https://www.bankofcanada.ca/valet/",
      preferredFromDay: firstBocDay,
      note: "Indicative daily spot rates; preferred over StatCan for months with Valet observations.",
    },
  ];

  return {
    daily,
    derived: {
      monthEnd: mergedMonthEnd,
      monthAvg: mergedMonthAvg,
      yearEnd: mergedYearEnd,
      yearAvg: mergedYearAvg,
      annualMethodology: {
        historicalAnnualAverage: {
          method: "equal_weighted_average_of_twelve_completed_monthly_averages",
          label:
            "Equally weighted average of twelve completed monthly average observations. Not a daily-observation mean.",
          incompleteYearsEmittedAsCompleted: false,
        },
        modernAnnualAverage: {
          method: "arithmetic_mean_of_daily_observations",
          label:
            "Arithmetic mean of daily Bank of Canada observations, retained where that calendar year is complete.",
        },
        yearEnd: {
          method: "december_completed_month_end_observation",
          label:
            "Year-end rate is the completed December month-end observation. Twelve monthly observations are not required when that December observation exists.",
        },
      },
      latestAvailable: bocDerived.latestAvailable,
      backtestDefault: {
        fxMonthEnd: mergedMonthEnd.filter((row) => row.includeInHistoricalBacktests !== false),
        fxMonthAverage: mergedMonthAvg.filter((row) => row.includeInHistoricalBacktests !== false),
        note:
          "Pre-2017 month-end and monthly-average rows may come from StatCan archived BoC monthly tables; post-2017 segments use BoC Valet daily observations aggregated by existing rules.",
      },
    },
    sourceHistory,
    transitionMonth,
  };
}