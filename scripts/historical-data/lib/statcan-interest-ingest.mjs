import path from "node:path";
import { readFile, mkdir, writeFile, access } from "node:fs/promises";
import { PATHS } from "./paths.mjs";
import { downloadToBuffer } from "./http.mjs";

export const STATCAN_INTEREST_TABLE_ID = "10100122";
export const STATCAN_INTEREST_TABLE_URL =
  "https://www150.statcan.gc.ca/n1/tbl/csv/10100122-eng.zip";
export const DEFAULT_STATCAN_INTEREST_ZIP = path.join(
  PATHS.sources,
  "statcan-interest-10100122.zip"
);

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
  return fields.map((f) => f.trim().replace(/^"|"$/g, ""));
}

function refDateToMonth(refDate) {
  const text = String(refDate).trim();
  if (/^\d{4}-\d{2}$/.test(text)) return text;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text.slice(0, 7);
  const d = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function ensureStatCanInterestZip(zipPath = DEFAULT_STATCAN_INTEREST_ZIP) {
  await mkdir(path.dirname(zipPath), { recursive: true });
  try {
    await access(zipPath);
    return zipPath;
  } catch {
    const buffer = await downloadToBuffer(STATCAN_INTEREST_TABLE_URL);
    await writeFile(zipPath, buffer);
    return zipPath;
  }
}

export async function loadStatCanInterestCsvText(zipPath = DEFAULT_STATCAN_INTEREST_ZIP) {
  const { default: AdmZip } = await import("adm-zip");
  const buffer = await readFile(zipPath);
  const zip = new AdmZip(buffer);
  const entry = zip
    .getEntries()
    .find((e) => /\.csv$/i.test(e.entryName) && !e.isDirectory);
  if (!entry) throw new Error(`StatCan interest CSV not found inside ${zipPath}`);
  return entry.getData().toString("utf8");
}

/**
 * @param {string} csvText full table CSV
 * @param {string} rateLabel exact "Rates" column label
 */
export function parseStatCanInterestRows(csvText, rateLabel) {
  const lines = csvText.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim());
  if (!lines.length) return [];
  const header = parseCsvLine(lines[0]);
  const refIdx = header.findIndex((h) => h.toLowerCase() === "ref_date");
  const ratesIdx = header.findIndex((h) => h.toLowerCase() === "rates");
  const valueIdx = header.findIndex((h) => h.toUpperCase() === "VALUE");
  const vectorIdx = header.findIndex((h) => h.toLowerCase() === "vector");
  if (refIdx < 0 || ratesIdx < 0 || valueIdx < 0) {
    throw new Error(`Unexpected StatCan interest CSV header: ${header.join(",")}`);
  }

  const rows = [];
  for (let i = 1; i < lines.length; i += 1) {
    const parts = parseCsvLine(lines[i]);
    if (parts.length <= valueIdx) continue;
    if (parts[ratesIdx] !== rateLabel) continue;
    const month = refDateToMonth(parts[refIdx]);
    const raw = parts[valueIdx];
    if (!month || raw === "" || raw === ".." || raw === "..." || raw === "F") continue;
    const numeric = Number(raw);
    if (!Number.isFinite(numeric) || numeric < -90) continue;
    rows.push({
      month,
      value: numeric / 100,
      originalUnits: "percent_annualized",
      normalizedUnits: "decimal_annualized_yield",
      notHoldingPeriodReturn: true,
      sourceVector: vectorIdx >= 0 ? parts[vectorIdx] : null,
      method: "published_monthly_statcan_table_10100122",
      observationConvention: "statistics_canada_published_monthly",
    });
  }
  rows.sort((a, b) => (a.month < b.month ? -1 : 1));
  const seen = new Set();
  const deduped = [];
  for (const row of rows) {
    if (seen.has(row.month)) continue;
    seen.add(row.month);
    deduped.push(row);
  }
  return deduped;
}

export function statcanInterestSourceMeta() {
  return {
    organization: "Statistics Canada",
    tableId: STATCAN_INTEREST_TABLE_ID,
    survey: "Financial market statistics (10-10-0122-01)",
    url: STATCAN_INTEREST_TABLE_URL,
    redistribution:
      "Statistics Canada Open Licence applies to table extracts; verify for downstream republication.",
    note:
      "Monthly financial market statistics; many chartered-bank posted rate series end in the archived table near 2019-09 while modern BoC posted series continue on separate Valet ids.",
  };
}