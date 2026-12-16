import { parseFrenchDateToken, isMissingFrenchValue } from "./dates.mjs";
import { percentPointsToDecimal, marketTotalReturnFromFactors } from "./returns.mjs";

const ANNUAL_SECTION_MARKERS = [
  "annual factors:",
  "annual returns:",
  "yearly",
];

export async function extractZipCsvEntries(zipBuffer) {
  const { default: AdmZip } = await importAdmZip();
  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries().filter((entry) => /\.csv$/i.test(entry.entryName) && !entry.isDirectory);
  return entries.map((entry) => ({
    name: entry.entryName,
    text: entry.getData().toString("utf8"),
  }));
}

async function importAdmZip() {
  try {
    const mod = await import("adm-zip");
    return mod;
  } catch {
    throw new Error(
      "adm-zip is required for Kenneth French ZIP files. Run: npm install --save-dev adm-zip"
    );
  }
}

function looksLikeFrenchFactorHeader(line) {
  const lower = line.trim().toLowerCase();
  return (
    lower.startsWith("date") ||
    lower.includes("mkt-rf") ||
    /^,mkt-rf/i.test(line)
  );
}

function looksLikeFrenchDateToken(token) {
  const trimmed = String(token).trim();
  return /^\d{6}$/.test(trimmed) || /^\d{8}$/.test(trimmed);
}

export function splitFrenchCsvSections(text, options = {}) {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  let headerLineIndex = -1;
  let dataStartIndex = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    if (looksLikeFrenchFactorHeader(line)) {
      headerLineIndex = i;
      dataStartIndex = i + 1;
      break;
    }
  }

  if (headerLineIndex < 0) {
    for (let i = 0; i < lines.length; i += 1) {
      const first = lines[i].split(",")[0].trim();
      if (looksLikeFrenchDateToken(first)) {
        if (i === 0) {
          throw new Error("French CSV: data row without header");
        }
        headerLineIndex = i - 1;
        dataStartIndex = i;
        break;
      }
    }
  }

  if (headerLineIndex < 0 || dataStartIndex < 0) {
    throw new Error("French CSV: could not locate factor table header");
  }

  const annualStart = lines.findIndex((line, index) => {
    if (index <= headerLineIndex) return false;
    const lower = line.trim().toLowerCase();
    return ANNUAL_SECTION_MARKERS.some((marker) => lower.startsWith(marker));
  });

  const dataEnd = annualStart >= 0 ? annualStart : lines.length;
  const headerParts = lines[headerLineIndex]
    .split(",")
    .map((part) => part.trim())
    .filter((part, index) => index > 0 || part !== "");
  const normalizedHeader =
    headerParts[0] === "" || headerParts[0].toLowerCase() === "date"
      ? headerParts.slice(1)
      : headerParts;

  const dataLines = lines.slice(dataStartIndex, dataEnd).filter((line) => line.trim() !== "");

  return {
    header: normalizedHeader,
    dataLines,
    tableInterpretation: {
      weighting: options.tableWeighting ?? "value_weighted_research_portfolios",
      returnMethodology: "excess_returns_plus_rf_for_market_total_return",
      frequency: options.frequency ?? "monthly",
      role:
        options.tableRole ??
        (normalizedHeader.includes("Mkt-RF") ? "fama_french_factors" : "fama_french_portfolios"),
    },
  };
}

export function parseFrenchFactorTable(text, options = {}) {
  const preferredTableName = options.tableName;
  const { header, dataLines, tableInterpretation } = splitFrenchCsvSections(text, options);
  const frequency = options.frequency || "auto-monthly";
  const columns = header;
  const columnSeries = Object.fromEntries(columns.map((name) => [name, []]));
  const duplicatePeriods = [];

  for (const line of dataLines) {
    const parts = line.split(",");
    const dateToken = parts[0].trim() === "" ? parts[1]?.trim() : parts[0].trim();
    const valueParts = parts[0].trim() === "" ? parts.slice(2) : parts.slice(1);
    const period = parseFrenchDateToken(dateToken, frequency);
    if (!period) break;
    const values = valueParts.map((part) => {
      const trimmed = part.trim();
      if (isMissingFrenchValue(trimmed)) return null;
      return percentPointsToDecimal(trimmed);
    });
    for (let i = 0; i < columns.length; i += 1) {
      const value = values[i];
      if (value == null) continue;
      const series = columnSeries[columns[i]];
      const last = series[series.length - 1];
      if (last && last.period === period) {
        duplicatePeriods.push({ column: columns[i], period });
        continue;
      }
      series.push({ period, return: value });
    }
  }

  return {
    columns,
    columnSeries,
    header,
    tableName: preferredTableName,
    tableInterpretation,
    duplicatePeriods,
  };
}

export function buildMarketAndRiskFreeSeries(columnSeries) {
  const mktRf = columnSeries["Mkt-RF"] || columnSeries["Mkt-RF "] || [];
  const rf = columnSeries.RF || columnSeries["RF "] || [];
  const rfByPeriod = new Map(rf.map((row) => [row.period, row.return]));
  const market = [];
  const alignedRf = [];
  for (const row of mktRf) {
    const riskFree = rfByPeriod.get(row.period);
    if (riskFree == null) continue;
    const total = marketTotalReturnFromFactors(row.return * 100, riskFree * 100);
    market.push({ period: row.period, return: total });
    alignedRf.push({ period: row.period, return: riskFree });
  }
  return { marketTotalReturn: market, riskFree: alignedRf, mktRf };
}

export function portfolioColumnsToSeries(columnSeries, options = {}) {
  const result = {};
  for (const [name, rows] of Object.entries(columnSeries)) {
    if (!rows.length) continue;
    result[options.keyPrefix ? `${options.keyPrefix}${name}` : name] = rows;
  }
  return result;
}