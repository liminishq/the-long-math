import { BOC_VALET } from "../config/datasets.mjs";
import { fetchBocSeries } from "./boc-valet.mjs";
import { nextCalendarMonth } from "./libra-tbill-ingest.mjs";

export const CORRA_COMPOUNDED_INDEX_SERIES = "CORRA.COMPOUNDED.INDEX";
export const CORRA_WEIGHTED_MEAN_RATE_SERIES = "CORRA_WEIGHTED_MEAN_RATE";

export function lastCalendarDayOfMonth(month) {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText);
  const day = new Date(year, monthIndex, 0).getDate();
  return `${yearText}-${monthText}-${String(day).padStart(2, "0")}`;
}

/**
 * Convert a BoC Valet CORRA rate observation to decimal annualized yield.
 * Valet publishes percent points (e.g. 2.75). Normalized rows store decimals only.
 */
export function corraRateAnnualizedDecimal(row) {
  if (row.normalizedUnits === "decimal_annualized_yield") {
    return row.value;
  }
  if (row.originalUnits === "percent_annualized" || row.originalUnits === "percent") {
    const raw = row.valueRaw ?? row.value;
    return raw / 100;
  }
  return row.value;
}

export async function fetchCorraCompoundedIndexDaily(options = {}) {
  const start = options.startDate || "2020-06-01";
  const end = options.endDate || new Date().toISOString().slice(0, 10);
  const rows = await fetchBocSeries(CORRA_COMPOUNDED_INDEX_SERIES, {
    startDate: start,
    endDate: end,
    seriesKind: "index",
  });
  return rows.map((row) => ({
    day: row.day,
    index: row.value,
  }));
}

/**
 * Valet observation dates are publication dates for the compounded index.
 * CORRA_WEIGHTED_MEAN_RATE uses the same publication cadence on business days.
 */
export async function fetchCorraWeightedMeanRateDaily(options = {}) {
  const start = options.startDate || "2020-06-01";
  const end = options.endDate || new Date().toISOString().slice(0, 10);
  const rows = await fetchBocSeries(CORRA_WEIGHTED_MEAN_RATE_SERIES, {
    startDate: start,
    endDate: end,
    seriesKind: "yield",
  });
  return rows.map((row) => ({
    day: row.day,
    valueRaw: row.value,
    value: row.value / 100,
    originalUnits: "percent_annualized",
    normalizedUnits: "decimal_annualized_yield",
  }));
}

/**
 * Last published CORRA compounded index observation in each calendar month.
 */
export function monthEndCorraIndexLevels(dailyIndexRows) {
  const byMonth = new Map();
  for (const row of dailyIndexRows) {
    const month = row.day.slice(0, 7);
    const existing = byMonth.get(month);
    const indexLevel = row.index ?? row.level;
    if (!existing || row.day > existing.day) {
      byMonth.set(month, { month, day: row.day, index: indexLevel });
    }
  }
  return [...byMonth.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/**
 * A calendar month is complete when it is not the still-open month at the end of the series.
 * Historical months use the last published business-day index even when that day is before
 * the calendar month-end (e.g. month-end holidays). Only the terminal month with source
 * coverage before calendar month-end is month-to-date.
 */
export function corraMonthCompletionStatus(monthEndRow, options = {}) {
  const month = monthEndRow.day.slice(0, 7);
  const lastCalendarDay = lastCalendarDayOfMonth(month);
  const seriesLastDay = options.seriesLastDay ?? monthEndRow.day;
  const isTerminalPartialMonth =
    month === seriesLastDay.slice(0, 7) && seriesLastDay < lastCalendarDay;
  if (isTerminalPartialMonth) {
    return {
      complete: false,
      completeness: "month_to_date",
      reason:
        "Source coverage ends before calendar month-end; not a completed monthly period.",
      lastPublishedDay: monthEndRow.day,
      calendarMonthEnd: lastCalendarDay,
      seriesLastObservationDay: seriesLastDay,
    };
  }
  return {
    complete: true,
    completeness: "complete_calendar_month",
    lastPublishedDay: monthEndRow.day,
    calendarMonthEnd: lastCalendarDay,
    note:
      monthEndRow.day < lastCalendarDay
        ? "Valuation uses last published business day; does not imply accrual through calendar month-end."
        : null,
  };
}

/**
 * Holding-period returns between consecutive completed calendar months only.
 * Uses last published business-day index in each month; does not assume full calendar-month accrual.
 */
export function monthlyReturnsFromCorraIndex(monthEndLevels, options = {}) {
  const completionFor =
    options.completionFor ||
    ((row) => corraMonthCompletionStatus(row, { seriesLastDay: options.seriesLastDay }));
  const completed = monthEndLevels
    .map((row) => ({ ...row, completion: row.completion ?? completionFor(row) }))
    .filter((row) => row.completion.complete);

  const output = [];
  const skippedNonConsecutive = [];

  for (let i = 1; i < completed.length; i += 1) {
    const prev = completed[i - 1];
    const curr = completed[i];
    const prevMonth = prev.month || prev.day.slice(0, 7);
    const currMonth = curr.month || curr.day.slice(0, 7);

    if (nextCalendarMonth(prevMonth) !== currMonth) {
      skippedNonConsecutive.push({
        fromMonth: prevMonth,
        toMonth: currMonth,
        reason: "non_consecutive_completed_months",
      });
      continue;
    }

    output.push({
      month: currMonth,
      return: curr.index / prev.index - 1,
      indexEndDay: curr.day,
      priorIndexDay: prev.day,
      valuationConvention:
        "Ratio of last published official CORRA compounded index business-day values in consecutive completed calendar months.",
    });
  }
  return { monthlyReturns: output, skippedNonConsecutive };
}

/**
 * Exploratory reconstruction using BoC formula:
 * Index_i = Index_{i-1} * (1 + CORRA_{i-1} * d_{i-1} / 365)
 * CORRA_{i-1} applies to calendar days from business day i-1 through i.
 */
export function reconstructCorraIndexFromRates(rateRows, options = {}) {
  const startLevel = options.startLevel ?? 100;
  const startDay = options.startDay ?? "2020-06-12";
  const sorted = [...rateRows].sort((a, b) => (a.day < b.day ? -1 : 1));
  const startIdx = sorted.findIndex((row) => row.day === startDay);
  if (startIdx < 0) throw new Error(`CORRA rate series missing base day ${startDay}`);
  const output = [{ day: startDay, index: startLevel }];
  for (let i = startIdx + 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const prevDate = new Date(`${prev.day}T00:00:00Z`);
    const currDate = new Date(`${curr.day}T00:00:00Z`);
    const d = Math.round((currDate - prevDate) / (24 * 3600 * 1000));
    if (d <= 0) continue;
    const corraPrev = corraRateAnnualizedDecimal(prev);
    const level = output[output.length - 1].index * (1 + (corraPrev * d) / 365);
    output.push({ day: curr.day, index: level });
  }
  return output;
}

export function maxAbsoluteIndexGap(reconstructed, official) {
  const officialByDay = new Map(
    official.map((row) => [row.day, row.index ?? row.level])
  );
  let maxGap = 0;
  let worstDay = null;
  for (const row of reconstructed) {
    const officialLevel = officialByDay.get(row.day);
    if (officialLevel == null) continue;
    const candidate = row.index ?? row.level;
    const gap = Math.abs(candidate - officialLevel);
    if (gap > maxGap) {
      maxGap = gap;
      worstDay = row.day;
    }
  }
  return { maxAbsoluteGap: maxGap, worstDay };
}

export const CORRA_SOURCE_HISTORY = [
  {
    segment: "bank_of_canada_valet",
    organization: "Bank of Canada",
    url: `${BOC_VALET}/observations/${CORRA_COMPOUNDED_INDEX_SERIES}/json`,
    methodologyUrl:
      "https://www.bankofcanada.ca/rates/interest-rates/corra/methodology-calculating-corra/",
    termsUrl: "https://www.bankofcanada.ca/terms/",
    note:
      "CORRA Compounded Index is an overnight-repo cumulative index from 2020-06-12; not equivalent to rolling 3-month T-bill total return.",
  },
];