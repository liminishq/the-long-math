import path from "node:path";
import { readFile } from "node:fs/promises";
import { downloadToBuffer } from "./http.mjs";
import { monthToOrdinal, ordinalToMonth } from "./dates.mjs";
import { inflationRateFromCpiLevels } from "./returns.mjs";
import { PATHS } from "./paths.mjs";

const BLS_2025_SHUTDOWN_ANNUAL_AVERAGE = {
  geography: "USA",
  year: "2025",
  method: "bls_2025_shutdown_faq_average_of_11_published_monthly_indexes",
  reference:
    "https://www.bls.gov/cpi/additional-resources/2025-federal-government-shutdown-impact-cpi-faq.htm",
  note:
    "October 2025 all-items index was not published; BLS 2025 annual average uses arithmetic mean of eleven published monthly index values for 2025.",
};

function isConsecutiveCalendarMonth(prevMonth, currMonth) {
  return monthToOrdinal(currMonth) === monthToOrdinal(prevMonth) + 1;
}

export function deriveCpiMetrics(rows, meta = {}) {
  const monthlyInflation = [];
  const multiMonthInflation = [];
  const missingSourceMonths = [];
  const yoyInflation = [];
  const rowsByMonth = new Map(rows.map((row) => [row.month, row]));
  const byYear = new Map();

  for (let i = 1; i < rows.length; i += 1) {
    const prev = rows[i - 1];
    const curr = rows[i];
    if (isConsecutiveCalendarMonth(prev.month, curr.month)) {
      const rate = inflationRateFromCpiLevels(prev.index, curr.index);
      if (rate != null) {
        monthlyInflation.push({ month: curr.month, return: rate });
      }
    } else {
      const spanMonths = monthToOrdinal(curr.month) - monthToOrdinal(prev.month);
      const rate = inflationRateFromCpiLevels(prev.index, curr.index);
      if (rate != null) {
        multiMonthInflation.push({
          endMonth: curr.month,
          startMonth: prev.month,
          spanMonths,
          return: rate,
          label: `${spanMonths}-month_change`,
        });
      }
      for (let gap = 1; gap < spanMonths; gap += 1) {
        missingSourceMonths.push(ordinalToMonth(monthToOrdinal(prev.month) + gap));
      }
    }

    const prevYearMonth = `${Number(curr.month.slice(0, 4)) - 1}-${curr.month.slice(5)}`;
    const prevYearRow = rowsByMonth.get(prevYearMonth);
    if (prevYearRow) {
      const yoy = inflationRateFromCpiLevels(prevYearRow.index, curr.index);
      if (yoy != null) yoyInflation.push({ month: curr.month, return: yoy });
    }
  }

  for (const row of rows) {
    const year = row.month.slice(0, 4);
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year).push({ month: row.month, index: row.index });
  }

  const annualAverageIndex = [];
  const decemberToDecember = [];
  const annualAverageInflation = [];

  for (const [year, yearRows] of [...byYear.entries()].sort()) {
    const indices = yearRows.map((row) => row.index);
    const monthsPresent = yearRows.map((row) => row.month);
    if (indices.length === 12) {
      annualAverageIndex.push({
        year,
        index: indices.reduce((a, b) => a + b, 0) / 12,
        monthsIncluded: monthsPresent,
        completeness: "complete_calendar_year",
      });
    } else if (
      meta.geography === "USA" &&
      year === "2025" &&
      indices.length === 11 &&
      !monthsPresent.includes("2025-10")
    ) {
      annualAverageIndex.push({
        year,
        index: indices.reduce((a, b) => a + b, 0) / 11,
        monthsIncluded: monthsPresent,
        completeness: "incomplete_calendar_year_official_11_month_average",
        ...BLS_2025_SHUTDOWN_ANNUAL_AVERAGE,
      });
    } else if (indices.length > 0) {
      annualAverageIndex.push({
        year,
        index: indices.reduce((a, b) => a + b, 0) / indices.length,
        monthsIncluded: monthsPresent,
        completeness: "partial_calendar_year",
        monthCount: indices.length,
      });
    }
  }

  for (let i = 1; i < annualAverageIndex.length; i += 1) {
    const prev = annualAverageIndex[i - 1];
    const curr = annualAverageIndex[i];
    const rate = inflationRateFromCpiLevels(prev.index, curr.index);
    if (rate != null) {
      annualAverageInflation.push({
        year: curr.year,
        return: rate,
        priorYearCompleteness: prev.completeness,
        yearCompleteness: curr.completeness,
      });
    }
  }

  const decRows = rows.filter((row) => row.month.endsWith("-12"));
  for (let i = 1; i < decRows.length; i += 1) {
    const prev = decRows[i - 1];
    const curr = decRows[i];
    const rate = inflationRateFromCpiLevels(prev.index, curr.index);
    if (rate != null) {
      decemberToDecember.push({ year: curr.month.slice(0, 4), return: rate });
    }
  }

  return {
    monthlyInflation,
    multiMonthInflation,
    missingSourceMonths: [...new Set(missingSourceMonths)].sort(),
    yearOverYearInflation: yoyInflation,
    annualAverageIndex,
    annualAverageInflation,
    decemberToDecemberInflation: decemberToDecember,
    sourceGaps:
      missingSourceMonths.length > 0
        ? {
            missingMonths: [...new Set(missingSourceMonths)].sort(),
            documented: true,
          }
        : undefined,
  };
}

function augmentCpiRows(rows, meta) {
  const withMissingMeta = rows.map((row) => ({
    ...row,
    observationStatus: row.observationStatus ?? "published",
  }));
  return {
    ...meta,
    frequency: "monthly",
    data: withMissingMeta,
    derived: deriveCpiMetrics(withMissingMeta, meta),
  };
}

export async function fetchBlsCpiMonthly(seriesId = "CUUR0000SA0") {
  const url = `https://download.bls.gov/pub/time.series/cu/cu.data.1.AllItems`;
  const buffer = await downloadToBuffer(url, {
    headers: { "User-Agent": "TheLongMath-HistoricalData/1.0 contact@thelongmath.com" },
  });
  const lines = buffer.toString("utf8").split(/\r?\n/);
  const rows = [];
  for (const line of lines) {
    const parts = line.split("\t").map((part) => part.trim());
    if (parts.length < 4) continue;
    if (parts[0] !== seriesId) continue;
    const year = parts[1];
    const period = parts[2];
    const valueText = parts[3];
    if (period === "M13") continue;
    if (!/^M(0[1-9]|1[0-2])$/.test(period)) continue;
    if (valueText === "-" || valueText === "") continue;
    const value = Number(valueText);
    if (!Number.isFinite(value) || value <= 0) continue;
    const month = `${year}-${period.slice(1)}`;
    rows.push({ month, index: value });
  }
  rows.sort((a, b) => (a.month < b.month ? -1 : 1));
  return augmentCpiRows(rows, {
    geography: "USA",
    sourceSeriesId: seriesId,
    source: "bls",
  });
}

function parseStatCanCpiCsvText(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const cleanField = (part) => part.replace(/^"+|"+$/g, "").trim();
  const header = lines[0].split(",").map(cleanField);
  const refIdx = header.indexOf("REF_DATE");
  const geoIdx = header.indexOf("GEO");
  const valIdx = header.indexOf("VALUE");
  const productIdx = header.indexOf("Products and product groups");
  const uomIdx = header.indexOf("UOM");
  if (refIdx < 0 || geoIdx < 0 || valIdx < 0 || productIdx < 0) {
    throw new Error("Statistics Canada CPI CSV: missing expected columns");
  }
  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    const parts = line.split(",").map(cleanField);
    if (parts.length < header.length) continue;
    const geo = parts[geoIdx];
    if (geo !== "Canada") continue;
    if (parts[productIdx] !== "All-items") continue;
    if (parts[uomIdx] !== "2002=100") continue;
    const refDate = parts[refIdx];
    const valueText = parts[valIdx];
    if (!/^\d{4}-\d{2}$/.test(refDate)) continue;
    if (!valueText || valueText === ".." || valueText === "...") continue;
    const value = Number(valueText);
    if (!Number.isFinite(value) || value <= 0) continue;
    rows.push({ month: refDate, index: value });
  }
  rows.sort((a, b) => (a.month < b.month ? -1 : 1));
  return rows;
}

export function buildStatCanCpiPayloadFromRows(rows) {
  return augmentCpiRows(rows, {
    geography: "CAN",
    sourceSeriesId: "1810000401",
    source: "statistics_canada",
  });
}

export async function loadStatCanCpiFromLocalZip(zipPath = path.join(PATHS.sources, "statcan-cpi.zip")) {
  const zipBuffer = await readFile(zipPath);
  const { default: AdmZip } = await import("adm-zip");
  const zip = new AdmZip(zipBuffer);
  const csvEntry =
    zip.getEntries().find((entry) => entry.entryName.endsWith("18100004.csv")) ||
    zip.getEntries().find((entry) => entry.entryName.toLowerCase().endsWith(".csv"));
  if (!csvEntry) throw new Error("Statistics Canada CPI zip: CSV not found");
  const text = csvEntry.getData().toString("utf8").replace(/^\uFEFF/, "");
  const rows = parseStatCanCpiCsvText(text);
  return buildStatCanCpiPayloadFromRows(rows);
}

export async function fetchStatCanCpiMonthly() {
  const metaUrl = "https://www150.statcan.gc.ca/t1/wds/rest/getFullTableDownloadCSV/18100004/en";
  const metaResponse = await downloadToBuffer(metaUrl);
  const meta = JSON.parse(metaResponse.toString("utf8"));
  const downloadUrl = meta?.object;
  if (typeof downloadUrl !== "string") {
    throw new Error("Statistics Canada WDS: missing CSV download URL");
  }
  const zipBuffer = await downloadToBuffer(downloadUrl);
  const { default: AdmZip } = await import("adm-zip");
  const zip = new AdmZip(zipBuffer);
  const csvEntry =
    zip.getEntries().find((entry) => entry.entryName.endsWith("18100004.csv")) ||
    zip.getEntries().find((entry) => entry.entryName.toLowerCase().endsWith(".csv"));
  if (!csvEntry) throw new Error("Statistics Canada CPI zip: CSV not found");
  const text = csvEntry.getData().toString("utf8").replace(/^\uFEFF/, "");
  return buildStatCanCpiPayloadFromRows(parseStatCanCpiCsvText(text));
}

export function rederiveCpiFromIndexLevels(rows, meta) {
  return augmentCpiRows(rows, meta);
}

export { augmentCpiRows };