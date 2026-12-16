import path from "node:path";
import { readFile } from "node:fs/promises";
import { PATHS } from "./paths.mjs";

const DEFAULT_ZIP_PATH = path.join(PATHS.sources, "statcan-fx-10100009.zip");
const TABLE_ID = "10100009";
const TABLE_URL = "https://www150.statcan.gc.ca/n1/tbl/csv/10100009-eng.zip";

/** @type {Record<string, { monthlyAvg: string, monthEnd: string | null }>} */
export const STATCAN_FX_SERIES_LABELS = {
  USD: {
    monthlyAvg: "United States dollar, noon spot rate, average",
    monthEnd: "United States dollar, closing spot rate",
  },
  GBP: {
    monthlyAvg: "United Kingdom pound sterling, noon spot rate, average",
    monthEnd: "United Kingdom pound sterling, closing spot rate for the last day of the month",
  },
  JPY: {
    monthlyAvg: "Japanese yen, noon spot rate, average",
    monthEnd: "Japanese yen, closing spot rate for the last day of the month",
  },
  CHF: {
    monthlyAvg: "Swiss franc, noon spot rate, average",
    monthEnd: "Swiss franc, closing spot rate for the last day of the month",
  },
  AUD: {
    monthlyAvg: "Australian dollar, noon spot rate, average",
    monthEnd: "Australian dollar, closing spot rate for the last day of the month",
  },
  EUR: {
    monthlyAvg: "European euro, noon spot rate, average",
    monthEnd: "European euro, closing spot rate for the last day of the month",
  },
  NOK: {
    monthlyAvg: "Norwegian krone, noon spot rate, average",
    monthEnd: "Norwegian krone, closing spot rate for the last day of the month",
  },
  SEK: {
    monthlyAvg: "Swedish krona, noon spot rate, average",
    monthEnd: "Swedish krona, closing spot rate for the last day of the month",
  },
  HKD: {
    monthlyAvg: "Hong Kong dollar, noon spot rate, average",
    monthEnd: "Hong Kong dollar, closing spot rate for the last day of the month",
  },
  NZD: {
    monthlyAvg: "New Zealand dollar, noon spot rate, average",
    monthEnd: "New Zealand dollar, closing spot rate for the last day of the month",
  },
  MXN: {
    monthlyAvg: "Mexican pesos, noon spot rate, average",
    monthEnd: "Mexican peso, closing spot rate for the last day of the month",
  },
  DKK: {
    monthlyAvg: "Danish krone, noon spot rate, average",
    monthEnd: "Danish krone, closing spot rate for the last day of the month",
  },
};

function parseCsvLine(line) {
  const fields = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "," && !inQuotes) {
      fields.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  fields.push(current);
  return fields.map((f) => f.trim());
}

function lastCalendarDay(month) {
  const [y, m] = month.split("-").map(Number);
  const day = new Date(y, m, 0).getDate();
  return `${month}-${String(day).padStart(2, "0")}`;
}

function refDateToMonth(refDate) {
  const text = String(refDate).trim();
  if (/^\d{4}-\d{2}$/.test(text)) return text;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text.slice(0, 7);
  const d = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function loadStatCanFxCsvText(zipPath = DEFAULT_ZIP_PATH) {
  const { default: AdmZip } = await import("adm-zip");
  const buffer = await readFile(zipPath);
  const zip = new AdmZip(buffer);
  const entry = zip
    .getEntries()
    .find((e) => /^10100009\.csv$/i.test(path.basename(e.entryName)) && !e.isDirectory);
  if (!entry) throw new Error(`StatCan FX CSV not found inside ${zipPath}`);
  return entry.getData().toString("utf8");
}

/**
 * @param {string} currencyCode e.g. USD
 * @param {string} [zipPath]
 */
export async function parseStatCanFxSeries(currencyCode, zipPath = DEFAULT_ZIP_PATH) {
  const labels = STATCAN_FX_SERIES_LABELS[currencyCode];
  if (!labels) {
    return {
      currencyCode,
      available: false,
      reason: "not_mapped_in_statcan_table",
      monthlyAvg: [],
      monthEnd: [],
    };
  }

  const text = await loadStatCanFxCsvText(zipPath);
  const lines = text.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim());
  if (!lines.length) throw new Error("Empty StatCan FX CSV");

  const header = parseCsvLine(lines[0]).map((h) => h.replace(/^"|"$/g, ""));
  const refIdx = header.findIndex((h) => h.toLowerCase() === "ref_date");
  const typeIdx = header.findIndex((h) => h.toLowerCase() === "type of currency");
  const valueIdx = header.findIndex((h) => h.toUpperCase() === "VALUE");
  if (refIdx < 0 || typeIdx < 0 || valueIdx < 0) {
    throw new Error(`Unexpected StatCan FX CSV header: ${header.join(",")}`);
  }

  const monthlyAvg = [];
  const monthEnd = [];

  for (let i = 1; i < lines.length; i += 1) {
    const parts = parseCsvLine(lines[i]);
    if (parts.length <= valueIdx) continue;
    const typeLabel = parts[typeIdx].replace(/^"|"$/g, "");
    const month = refDateToMonth(parts[refIdx].replace(/^"|"$/g, ""));
    const rawValue = parts[valueIdx].replace(/^"|"$/g, "");
    if (!month || rawValue === "" || rawValue === ".." || rawValue === "...") continue;
    const value = Number(rawValue);
    if (!Number.isFinite(value) || value <= 0) continue;

    if (typeLabel === labels.monthlyAvg) {
      monthlyAvg.push({ month, value });
    } else if (labels.monthEnd && typeLabel === labels.monthEnd) {
      monthEnd.push({ month, value, day: lastCalendarDay(month) });
    }
  }

  monthlyAvg.sort((a, b) => (a.month < b.month ? -1 : 1));
  monthEnd.sort((a, b) => (a.month < b.month ? -1 : 1));

  return {
    currencyCode,
    available: true,
    tableId: TABLE_ID,
    sourceUrl: TABLE_URL,
    monthlyAvg,
    monthEnd,
  };
}

export function statcanSourceMeta() {
  return {
    organization: "Statistics Canada",
    tableId: TABLE_ID,
    survey: "Bank of Canada (table 10-10-0009-01 / CANSIM 176-0064)",
    url: TABLE_URL,
    archivedEnd: "2017-04",
    orientation: "CAD_per_unit_foreign",
    note:
      "Monthly Bank of Canada noon/closing rates as published by Statistics Canada; archived after March 2017 methodology change.",
  };
}