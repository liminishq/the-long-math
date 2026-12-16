import { compoundReturns } from "../../../lib/market-index-data.js";
import { monthToOrdinal, ordinalToMonth } from "./dates.mjs";

export function percentPointsToDecimal(value) {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return null;
  return numeric / 100;
}

export function marketTotalReturnFromFactors(mktRfPercent, rfPercent) {
  const mktRf = percentPointsToDecimal(mktRfPercent);
  const rf = percentPointsToDecimal(rfPercent);
  if (mktRf == null || rf == null) return null;
  return mktRf + rf;
}

export function compoundMonthlyToAnnual(monthlyReturnsByYear) {
  const years = Object.keys(monthlyReturnsByYear)
    .map(Number)
    .filter((year) => Number.isInteger(year))
    .sort((a, b) => a - b);
  const result = [];
  for (const year of years) {
    const months = monthlyReturnsByYear[year];
    if (!Array.isArray(months) || months.length !== 12) continue;
    result.push({
      year: String(year),
      return: compoundReturns(months),
    });
  }
  return result;
}

export function compoundDailyToMonthly(dailyRows) {
  if (!Array.isArray(dailyRows) || dailyRows.length === 0) return [];
  const buckets = new Map();
  for (const row of dailyRows) {
    const month = row.period.slice(0, 7);
  if (!buckets.has(month)) buckets.set(month, []);
    buckets.get(month).push(row.return);
  }
  const months = [...buckets.keys()].sort();
  const output = [];
  for (const month of months) {
    const returns = buckets.get(month);
    if (!returns.length) continue;
    let growth = 1;
    for (const r of returns) {
      if (typeof r !== "number" || !Number.isFinite(r) || r < -1) {
        throw new RangeError(`Invalid daily return in ${month}`);
      }
      growth *= 1 + r;
    }
    output.push({ month, return: growth - 1 });
  }
  return output;
}

export function cumulativeReturnIndex(rows, options = {}) {
  const periodField = options.periodField || (rows[0]?.day ? "day" : "month");
  const valueField = options.valueField || "return";
  let level = options.startLevel ?? 1;
  const output = [];
  for (const row of rows) {
    const r = row[valueField];
    if (typeof r !== "number" || !Number.isFinite(r) || r < -1) {
      throw new RangeError(`Invalid return at ${row[periodField]}`);
    }
    level *= 1 + r;
    output.push({ [periodField]: row[periodField], level });
  }
  return output;
}

export function inflationRateFromCpiLevels(prevLevel, currLevel) {
  if (!(prevLevel > 0) || !(currLevel > 0)) return null;
  return currLevel / prevLevel - 1;
}

export function convertForeignReturnToCad(nominalForeign, fxStart, fxEnd) {
  if (!(fxStart > 0) || !(fxEnd > 0)) return null;
  return (1 + nominalForeign) * (fxEnd / fxStart) - 1;
}

export function alignMonthEndFx(monthlyFx, months) {
  const byMonth = new Map(monthlyFx.map((row) => [row.month, row.value]));
  return months.map((month) => {
    const value = byMonth.get(month);
    if (value == null) throw new RangeError(`Missing month-end FX for ${month}`);
    return { month, value };
  });
}

export function groupReturnsByCalendarYear(monthlyRows) {
  const byYear = {};
  for (const row of monthlyRows) {
    const year = row.month.slice(0, 4);
    if (!byYear[year]) byYear[year] = [];
    byYear[year].push(row.return);
  }
  return byYear;
}

export function fillMissingMonths(rows, periodField = "month") {
  if (rows.length === 0) return rows;
  const sorted = [...rows].sort((a, b) => (a[periodField] < b[periodField] ? -1 : 1));
  let ordinal = monthToOrdinal(sorted[0][periodField]);
  const endOrdinal = monthToOrdinal(sorted[sorted.length - 1][periodField]);
  const byPeriod = new Map(sorted.map((row) => [row[periodField], row]));
  const filled = [];
  while (ordinal <= endOrdinal) {
    const period = ordinalToMonth(ordinal);
    const row = byPeriod.get(period);
    if (!row) throw new RangeError(`Missing month in series: ${period}`);
    filled.push(row);
    ordinal += 1;
  }
  return filled;
}

export { compoundReturns };