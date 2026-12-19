import { BOC_VALET } from "../config/datasets.mjs";
import { downloadToBuffer } from "./http.mjs";

/** Daily monthly averages need a real span, not a mid-month cluster of any size. */
const DAILY_AVERAGE_MIN_OBSERVATIONS = 10;
/** First observation on or before this day-of-month counts as covering the start of the month. */
const DAILY_AVERAGE_MAX_START_DAY = 7;
/**
 * Daily period-end tolerance in calendar days.
 * Covers weekends and a holiday sitting on the calendar month-end.
 * A 15 January last print is far outside this window.
 */
const DAILY_PERIOD_END_MAX_DAYS_BEFORE_MONTH_END = 4;
/** Weekly reference: the trailing month is complete only when its last print is within one week of month-end. */
const WEEKLY_CURRENT_PERIOD_MAX_DAYS_BEFORE_MONTH_END = 7;

function lastCalendarDayOfMonth(month) {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText);
  const day = new Date(year, monthIndex, 0).getDate();
  return `${yearText}-${monthText}-${String(day).padStart(2, "0")}`;
}

function calendarDayOfMonth(day) {
  return Number(day.slice(8, 10));
}

function daysBeforeCalendarMonthEnd(day) {
  const end = lastCalendarDayOfMonth(day.slice(0, 7));
  return calendarDayOfMonth(end) - calendarDayOfMonth(day);
}

function lastWeekdayOfMonth(month) {
  let cursor = lastCalendarDayOfMonth(month);
  while (true) {
    const date = new Date(`${cursor}T00:00:00Z`);
    const dow = date.getUTCDay();
    if (dow !== 0 && dow !== 6) return cursor;
    const previous = calendarDayOfMonth(cursor) - 1;
    cursor = `${month}-${String(previous).padStart(2, "0")}`;
  }
}

function completenessOrPartial(isComplete, isLatestOpenPeriod, openLabel) {
  if (isComplete) return "complete";
  if (isLatestOpenPeriod) return openLabel;
  return "partial";
}

function isValueValidForSeries(value, seriesKind) {
  if (!Number.isFinite(value)) return false;
  if (seriesKind === "fx") return value > 0;
  return true;
}

export function inferObservationCadence(sortedDays) {
  if (sortedDays.length < 3) return "sparse";
  const gaps = [];
  for (let i = 1; i < sortedDays.length; i += 1) {
    const prev = new Date(`${sortedDays[i - 1]}T00:00:00Z`);
    const curr = new Date(`${sortedDays[i]}T00:00:00Z`);
    gaps.push((curr - prev) / (24 * 3600 * 1000));
  }
  gaps.sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  if (median <= 2) return "daily";
  if (median <= 8) return "weekly";
  if (median <= 35) return "monthly";
  return "irregular";
}

export async function fetchBocSeries(seriesId, options = {}) {
  const start = options.startDate || "1950-01-01";
  const end = options.endDate || new Date().toISOString().slice(0, 10);
  const seriesKind = options.seriesKind || "fx";
  const url = `${BOC_VALET}/observations/${encodeURIComponent(seriesId)}/json?start_date=${start}&end_date=${end}`;
  const buffer = await downloadToBuffer(url);
  const payload = JSON.parse(buffer.toString("utf8"));
  const observations = payload?.observations;
  if (!Array.isArray(observations)) {
    throw new Error(`BoC Valet: unexpected response for ${seriesId}`);
  }
  const rows = [];
  for (const item of observations) {
    const day = item.d;
    const field = item[seriesId];
    const raw = field && typeof field === "object" ? field.v : field;
    if (raw == null || raw === "") continue;
    const value = Number(raw);
    if (!isValueValidForSeries(value, seriesKind)) continue;
    rows.push({ day, value });
  }
  rows.sort((a, b) => (a.day < b.day ? -1 : 1));
  const cadence = inferObservationCadence(rows.map((row) => row.day));
  rows.observationCadence = cadence;
  return rows;
}

/**
 * Daily series: a month-end observation exists only when the last print is the
 * last weekday or within a few calendar days of month-end. Observation count
 * alone does not make a mid-month print a completed month-end.
 * The latest month is complete when that period-end test passes.
 */
export function classifyDailyMonth({ month, firstDay, lastDay, observationCount, latestSeriesDay }) {
  const lastWeekday = lastWeekdayOfMonth(month);
  const periodEndAvailable =
    lastDay >= lastWeekday ||
    daysBeforeCalendarMonthEnd(lastDay) <= DAILY_PERIOD_END_MAX_DAYS_BEFORE_MONTH_END;
  const isLatest = Boolean(latestSeriesDay) && month === latestSeriesDay.slice(0, 7);
  const startsEarly = calendarDayOfMonth(firstDay) <= DAILY_AVERAGE_MAX_START_DAY;
  const averageComplete =
    periodEndAvailable && startsEarly && observationCount >= DAILY_AVERAGE_MIN_OBSERVATIONS;
  return {
    periodEndAvailable,
    monthEndCompleteness: completenessOrPartial(periodEndAvailable, isLatest, "month_to_date"),
    monthAvgCompleteness: completenessOrPartial(averageComplete, isLatest && !periodEndAvailable, "month_to_date"),
  };
}

/**
 * Weekly (or other sub-monthly reference) series: once a later month exists,
 * the last observation in the month is that month's reference print.
 * Do not require a daily observation count or a calendar month-end date.
 * The latest month stays partial unless its last print is within one weekly interval of month-end.
 */
export function classifyWeeklyMonth({ month, lastDay, latestSeriesDay, laterMonthExists }) {
  const isLatest = laterMonthExists === false || (latestSeriesDay && month === latestSeriesDay.slice(0, 7) && !laterMonthExists);
  const nearEnd = daysBeforeCalendarMonthEnd(lastDay) <= WEEKLY_CURRENT_PERIOD_MAX_DAYS_BEFORE_MONTH_END;
  if (laterMonthExists) return "complete";
  if (nearEnd && !isLatest) return "complete";
  if (nearEnd && isLatest) return "complete";
  return "month_to_date";
}

export function deriveFxAggregates(dailyRows, options = {}) {
  const excludeIncompleteFromBacktests = options.excludeIncompleteFromBacktests !== false;
  const monthBuckets = new Map();
  const yearBuckets = new Map();
  for (const row of dailyRows) {
    const month = row.day.slice(0, 7);
    const year = row.day.slice(0, 4);
    if (!monthBuckets.has(month)) monthBuckets.set(month, []);
    if (!yearBuckets.has(year)) yearBuckets.set(year, []);
    monthBuckets.get(month).push(row);
    yearBuckets.get(year).push(row);
  }

  const latestSeriesDay = dailyRows.length ? dailyRows[dailyRows.length - 1].day : null;

  const monthEnd = [];
  const monthAvg = [];
  const yearEnd = [];
  const yearAvg = [];
  const latest = [];

  for (const [month, rows] of [...monthBuckets.entries()].sort()) {
    const sorted = [...rows].sort((a, b) => (a.day < b.day ? -1 : 1));
    const values = sorted.map((r) => r.value);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const firstDay = sorted[0].day;
    const lastDay = sorted[sorted.length - 1].day;
    const classified = classifyDailyMonth({
      month,
      firstDay,
      lastDay,
      observationCount: sorted.length,
      latestSeriesDay,
    });
    const shared = {
      month,
      observationCount: sorted.length,
      firstObservationDay: firstDay,
      lastObservationDay: lastDay,
      orientation: "CAD_per_unit_foreign",
    };
    monthAvg.push({
      ...shared,
      value: mean,
      completeness: classified.monthAvgCompleteness,
      includeInHistoricalBacktests:
        classified.monthAvgCompleteness === "complete" || !excludeIncompleteFromBacktests,
      aggregateKind:
        classified.monthAvgCompleteness === "month_to_date"
          ? "month_to_date_average"
          : classified.monthAvgCompleteness === "complete"
            ? "completed_monthly_average"
            : "partial_monthly_average",
      method: "arithmetic_mean_of_daily_observations",
    });
    monthEnd.push({
      ...shared,
      value: sorted[sorted.length - 1].value,
      completeness: classified.monthEndCompleteness,
      includeInHistoricalBacktests:
        classified.monthEndCompleteness === "complete" || !excludeIncompleteFromBacktests,
      aggregateKind:
        classified.monthEndCompleteness === "month_to_date"
          ? "month_to_date_end"
          : classified.monthEndCompleteness === "complete"
            ? "completed_month_end"
            : "partial_month_end",
      method: "last_observation_in_month",
    });
  }

  for (const [year, rows] of [...yearBuckets.entries()].sort()) {
    const sorted = [...rows].sort((a, b) => (a.day < b.day ? -1 : 1));
    const values = sorted.map((r) => r.value);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const firstDay = sorted[0].day;
    const lastDay = sorted[sorted.length - 1].day;
    const isLatestYear = Boolean(latestSeriesDay) && latestSeriesDay.startsWith(year);
    const monthKeys = Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`);
    const averageComplete = monthKeys.every(
      (month) => monthAvg.find((row) => row.month === month)?.completeness === "complete"
    );
    const decemberEnd = monthEnd.find((row) => row.month === `${year}-12`);
    const yearEndComplete = decemberEnd?.completeness === "complete";
    const avgStatus = completenessOrPartial(averageComplete, isLatestYear, "year_to_date");
    const endStatus = completenessOrPartial(yearEndComplete, isLatestYear, "year_to_date");
    const shared = {
      year,
      observationCount: sorted.length,
      firstObservationDay: firstDay,
      lastObservationDay: lastDay,
      orientation: "CAD_per_unit_foreign",
    };
    yearAvg.push({
      ...shared,
      value: mean,
      completeness: avgStatus,
      includeInHistoricalBacktests: avgStatus === "complete" || !excludeIncompleteFromBacktests,
      aggregateKind: avgStatus === "year_to_date" ? "year_to_date_average" : avgStatus === "complete" ? "completed_annual_average" : "partial_annual_average",
      method: "arithmetic_mean_of_daily_observations",
      weighting: "daily_observations",
    });
    yearEnd.push({
      ...shared,
      value: yearEndComplete ? decemberEnd.value : sorted[sorted.length - 1].value,
      completeness: endStatus,
      includeInHistoricalBacktests: endStatus === "complete" || !excludeIncompleteFromBacktests,
      aggregateKind: endStatus === "year_to_date" ? "year_to_date_end" : endStatus === "complete" ? "completed_year_end" : "partial_year_end",
      method: yearEndComplete ? "december_completed_month_end_observation" : "last_observation_in_year",
    });
  }

  if (dailyRows.length) {
    const last = dailyRows[dailyRows.length - 1];
    latest.push({
      day: last.day,
      value: last.value,
      aggregateKind: "latest_available",
      orientation: "CAD_per_unit_foreign",
    });
  }

  const monthEndBacktest = monthEnd.filter((row) => row.includeInHistoricalBacktests);
  const monthAvgBacktest = monthAvg.filter((row) => row.includeInHistoricalBacktests);

  return {
    monthEnd,
    monthAvg,
    yearEnd,
    yearAvg,
    latestAvailable: latest,
    backtestDefault: {
      fxMonthEnd: monthEndBacktest,
      fxMonthAverage: monthAvgBacktest,
      note:
        "Monthly investment return conversion should use aligned period-end FX (monthEnd), not monthly averages of daily rates.",
    },
  };
}

export function deriveYieldMonthly(dailyRows, options = {}) {
  const cadence =
    options.cadence ||
    dailyRows.observationCadence ||
    inferObservationCadence(dailyRows.map((row) => row.day));
  const monthBuckets = new Map();
  for (const row of dailyRows) {
    const month = row.day.slice(0, 7);
    if (!monthBuckets.has(month)) monthBuckets.set(month, []);
    monthBuckets.get(month).push(row);
  }
  const months = [...monthBuckets.keys()].sort();
  const monthly = [];
  const latestSeriesDay = dailyRows.length ? dailyRows[dailyRows.length - 1].day : null;
  for (let index = 0; index < months.length; index += 1) {
    const month = months[index];
    const sorted = [...monthBuckets.get(month)].sort((a, b) => (a.day < b.day ? -1 : 1));
    const lastDay = sorted[sorted.length - 1].day;
    const laterMonthExists = index < months.length - 1;
    let completeness;
    if (cadence === "daily") {
      completeness = classifyDailyMonth({
        month,
        firstDay: sorted[0].day,
        lastDay,
        observationCount: sorted.length,
        latestSeriesDay,
      }).monthEndCompleteness;
    } else {
      completeness = classifyWeeklyMonth({
        month,
        lastDay,
        latestSeriesDay,
        laterMonthExists,
      });
    }
    monthly.push({
      month,
      value: sorted[sorted.length - 1].value / 100,
      observationCount: sorted.length,
      lastObservationDay: lastDay,
      completeness,
      samplingCadence: cadence,
      originalUnits: "percent_annualized",
      normalizedUnits: "decimal_annualized_yield",
      notHoldingPeriodReturn: true,
      method:
        cadence === "daily"
          ? "last_daily_observation_in_month"
          : "last_reference_observation_in_completed_month",
    });
  }
  return monthly;
}

/**
 * Annual summaries from completed monthly month-end yield rows (decimals).
 */
function annualMethodsForMonthlyRows(completedRows) {
  const sample = completedRows[0]?.method ?? "";
  if (sample.includes("fred_published_monthly_average")) {
    return {
      avg: "arithmetic_mean_of_twelve_published_monthly_averages",
      min: "minimum_of_twelve_published_monthly_averages",
      max: "maximum_of_twelve_published_monthly_averages",
      yearEnd: "december_published_monthly_average",
      avgNote:
        "Arithmetic mean of twelve FRED published monthly averages; not a daily-weighted annual average.",
    };
  }
  if (
    sample.includes("fred_published_monthly_observation") ||
    sample.includes("published_monthly_statcan") ||
    sample.includes("statistics_canada")
  ) {
    return {
      avg: "arithmetic_mean_of_twelve_published_monthly_observations",
      min: "minimum_of_twelve_published_monthly_observations",
      max: "maximum_of_twelve_published_monthly_observations",
      yearEnd: "december_published_monthly_observation",
      avgNote: "Mean of twelve source-published monthly observations; not a daily-weighted annual average.",
    };
  }
  if (sample.includes("volume_weighted_lending")) {
    return {
      avg: "arithmetic_mean_of_twelve_monthly_volume_weighted_lending_rates",
      min: "minimum_of_twelve_monthly_volume_weighted_lending_rates",
      max: "maximum_of_twelve_monthly_volume_weighted_lending_rates",
      yearEnd: "december_month_end_volume_weighted_lending_rate",
      avgNote:
        "Arithmetic mean of twelve month-end volume-weighted lending rates; not an annual lending-volume-weighted rate.",
    };
  }
  if (
    sample.includes("last_reference_observation") ||
    sample.includes("boc_monthly_reference") ||
    sample.includes("weekly")
  ) {
    return {
      avg: "arithmetic_mean_of_twelve_monthly_reference_observations",
      min: "minimum_of_twelve_monthly_reference_observations",
      max: "maximum_of_twelve_monthly_reference_observations",
      yearEnd: "december_monthly_reference_observation",
      minNote:
        "Minimum of monthly reference observations; not necessarily the lowest daily or weekly print in the year.",
    };
  }
  return {
    avg: "arithmetic_mean_of_twelve_month_end_yields",
    min: "minimum_of_twelve_month_end_yields",
    max: "maximum_of_twelve_month_end_yields",
    yearEnd: "december_month_end_yield",
    minNote:
      "Minimum of month-end observations; not necessarily the lowest daily rate during the year.",
  };
}

export function deriveYieldAnnualSummaries(monthEndYieldRows) {
  const byYear = new Map();
  for (const row of monthEndYieldRows || []) {
    const year = row.month.slice(0, 4);
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push(row);
  }
  const yearEnd = [];
  const yearAvg = [];
  const yearMin = [];
  const yearMax = [];
  const partialCalendarYears = [];
  const years = [...byYear.keys()].sort();

  for (const year of years) {
    const rows = byYear.get(year).sort((a, b) => (a.month < b.month ? -1 : 1));
    const completedRows = rows.filter((r) => r.completeness === "complete");
    const dec = rows.find((r) => r.month === `${year}-12`);
    const values = completedRows.map((r) => r.value);
    const isFullCalendarYear =
      completedRows.length === 12 &&
      completedRows[0].month.endsWith("-01") &&
      completedRows[completedRows.length - 1].month.endsWith("-12");

    if (isFullCalendarYear) {
      const methods = annualMethodsForMonthlyRows(completedRows);
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      yearAvg.push({
        year,
        value: mean,
        completeness: "complete_calendar_year",
        method: methods.avg,
        monthCount: 12,
        notHoldingPeriodReturn: true,
        note: methods.avgNote ?? null,
      });
      yearMin.push({
        year,
        value: Math.min(...values),
        completeness: "complete_calendar_year",
        method: methods.min,
        note: methods.minNote ?? null,
        monthCount: 12,
      });
      yearMax.push({
        year,
        value: Math.max(...values),
        completeness: "complete_calendar_year",
        method: methods.max,
        monthCount: 12,
      });
      if (dec) {
        yearEnd.push({
          year,
          value: dec.value,
          completeness: "complete_calendar_year",
          method: methods.yearEnd,
          referenceMonth: dec.month,
          lastObservationDay: dec.lastObservationDay ?? null,
        });
      }
    } else {
      partialCalendarYears.push({
        year,
        monthCount: rows.length,
        completedMonthCount: completedRows.length,
        firstMonth: rows[0]?.month,
        lastMonth: rows[rows.length - 1]?.month,
      });
    }
  }

  return { yearEnd, yearAvg, yearMin, yearMax, partialCalendarYears };
}