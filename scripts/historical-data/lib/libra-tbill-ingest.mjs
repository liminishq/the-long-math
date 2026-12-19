import path from "node:path";
import { readFile } from "node:fs/promises";
import AdmZip from "adm-zip";

const DATE_ROW = /^\d{4}-\d{2}-\d{2}$/;

export const LIBRA_TBILL_SOURCE_URL = "https://libra-investments.com/T-bill-index.ods";
export const LIBRA_TBILL_SOURCE_REL = "libra_investment_management/T-bill-index.ods";

export function defaultLibraTbillSourcePath(sourcesDir) {
  return path.join(sourcesDir, LIBRA_TBILL_SOURCE_REL);
}

export function parseOdsCellFromAttributes(attrs, displayText) {
  const valueTypeMatch = /office:value-type="([^"]+)"/.exec(attrs || "");
  const valueType = valueTypeMatch?.[1];
  if (valueType === "float") {
    const officeValue = /office:value="([^"]+)"/.exec(attrs || "");
    if (officeValue) return officeValue[1];
  }
  if (valueType === "date") {
    const dateValue = /office:date-value="([^"]+)"/.exec(attrs || "");
    if (dateValue) return dateValue[1].slice(0, 10);
  }
  return (displayText || "").trim();
}

function tableRowsFromOdsContentXml(xml) {
  const rows = [];
  const rowRe = /<table:table-row[^>]*>([\s\S]*?)<\/table:table-row>/g;
  const cellRe = /<table:table-cell([^>]*)>([\s\S]*?)<\/table:table-cell>/g;
  const textRe = /<text:[^>]+>([^<]*)<\/text:[^>]+>/g;

  let rowMatch;
  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const rowXml = rowMatch[1];
    const cells = [];
    let cellMatch;
    while ((cellMatch = cellRe.exec(rowXml)) !== null) {
      const attrs = cellMatch[1];
      const inner = cellMatch[2];
      const repeated = /number-columns-repeated="(\d+)"/.exec(attrs);
      const repeat = repeated ? Number(repeated[1]) : 1;
      const textParts = [];
      let textMatch;
      textRe.lastIndex = 0;
      while ((textMatch = textRe.exec(inner)) !== null) {
        textParts.push(textMatch[1]);
      }
      const displayText = textParts.join("").trim();
      const value = parseOdsCellFromAttributes(attrs, displayText);
      if (repeat >= 1024 && value === "") break;
      for (let i = 0; i < repeat; i += 1) cells.push(value);
    }
    if (cells.length) rows.push(cells);
  }
  return rows;
}

function lastCalendarDayOfMonth(month) {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText);
  const day = new Date(year, monthIndex, 0).getDate();
  return `${yearText}-${monthText}-${String(day).padStart(2, "0")}`;
}

export function nextCalendarMonth(month) {
  const [yearText, monthText] = month.split("-");
  let year = Number(yearText);
  let monthIndex = Number(monthText);
  monthIndex += 1;
  if (monthIndex > 12) {
    monthIndex = 1;
    year += 1;
  }
  return `${year}-${String(monthIndex).padStart(2, "0")}`;
}

export function calendarMonthsStrictlyBetween(prevMonth, currMonth) {
  const missing = [];
  let cursor = prevMonth;
  while (cursor !== currMonth) {
    cursor = nextCalendarMonth(cursor);
    if (cursor !== currMonth) missing.push(cursor);
  }
  return missing;
}

export function isValidMonthEndDay(day) {
  if (!DATE_ROW.test(day)) return false;
  const month = day.slice(0, 7);
  return day === lastCalendarDayOfMonth(month);
}

export function buildLibraMonthlyReturnsFromIndexLevels(indexLevels) {
  const byDay = new Map(indexLevels.map((row) => [row.day, row]));
  const monthlyReturns = [];
  const multiMonthCumulativeReturns = [];
  const missingIndexMonths = [];
  const excludedSingleMonthReturnPeriods = [];

  for (let i = 1; i < indexLevels.length; i += 1) {
    const prev = indexLevels[i - 1];
    const curr = indexLevels[i];
    const prevMonth = prev.day.slice(0, 7);
    const currMonth = curr.day.slice(0, 7);

    if (nextCalendarMonth(prevMonth) === currMonth) {
      monthlyReturns.push({
        month: currMonth,
        return: curr.level / prev.level - 1,
        indexEndDay: curr.day,
        priorIndexDay: prev.day,
      });
      continue;
    }

    const skipped = calendarMonthsStrictlyBetween(prevMonth, currMonth);
    for (const month of skipped) {
      if (!missingIndexMonths.includes(month)) missingIndexMonths.push(month);
    }

    const cumulativeReturn = curr.level / prev.level - 1;
    multiMonthCumulativeReturns.push({
      endMonth: currMonth,
      fromMonth: prevMonth,
      toMonth: currMonth,
      fromDay: prev.day,
      toDay: curr.day,
      return: cumulativeReturn,
      skippedCalendarMonths: skipped,
    });

    for (const month of skipped) {
      if (!excludedSingleMonthReturnPeriods.includes(month)) {
        excludedSingleMonthReturnPeriods.push(month);
      }
    }
    if (!excludedSingleMonthReturnPeriods.includes(currMonth)) {
      excludedSingleMonthReturnPeriods.push(currMonth);
    }
  }

  return {
    monthlyReturns,
    multiMonthCumulativeReturns,
    missingIndexMonths,
    excludedSingleMonthReturnPeriods,
    indexByDay: byDay,
  };
}

export function parseLibraTbillSpreadsheetRows(tableRows) {
  const methodology = [];
  const indexLevels = [];
  let reachedData = false;

  for (const cells of tableRows) {
    const first = (cells[0] || "").trim();
    const second = (cells[1] || "").trim();
    if (!reachedData) {
      if (DATE_ROW.test(first) && second) {
        reachedData = true;
        indexLevels.push({ day: first, level: Number(second) });
        continue;
      }
      if (first) methodology.push(second ? `${first} ${second}`.trim() : first);
      continue;
    }
    if (DATE_ROW.test(first) && second) {
      indexLevels.push({ day: first, level: Number(second) });
    }
  }

  indexLevels.sort((a, b) => (a.day < b.day ? -1 : 1));

  const seenDays = new Set();
  for (const row of indexLevels) {
    if (seenDays.has(row.day)) {
      throw new RangeError(`Duplicate Libra index observation: ${row.day}`);
    }
    seenDays.add(row.day);
    if (!isValidMonthEndDay(row.day)) {
      throw new RangeError(`Libra index observation is not a calendar month-end: ${row.day}`);
    }
    if (!Number.isFinite(row.level) || row.level <= 0) {
      throw new RangeError(`Invalid Libra index level on ${row.day}`);
    }
  }

  const returnSeries = buildLibraMonthlyReturnsFromIndexLevels(indexLevels);

  return {
    methodologyParagraphs: methodology,
    indexLevels,
    ...returnSeries,
  };
}

export async function loadLibraTbillIndexFromFile(sourcePath) {
  const buffer = await readFile(sourcePath);
  const zip = new AdmZip(buffer);
  const entry = zip.getEntry("content.xml");
  if (!entry) throw new Error("Libra ODS missing content.xml");
  const xml = entry.getData().toString("utf8");
  const tableRows = tableRowsFromOdsContentXml(xml);
  return parseLibraTbillSpreadsheetRows(tableRows);
}

export function reconcileReturnsToIndexLevels(indexLevels, monthlyReturns) {
  const byDay = new Map(indexLevels.map((row) => [row.day, row]));
  const errors = [];
  for (const row of monthlyReturns) {
    const prev = byDay.get(row.priorIndexDay);
    const curr = byDay.get(row.indexEndDay);
    if (!prev || !curr) {
      errors.push(`missing index pair for return ${row.month}`);
      continue;
    }
    const expected = curr.level / prev.level - 1;
    if (Math.abs(expected - row.return) > 1e-12) {
      errors.push(`return mismatch ${row.month}`);
    }
  }
  return { ok: errors.length === 0, errors };
}