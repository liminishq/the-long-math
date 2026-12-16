import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import {
  assertMonthlyReturnRows,
  compoundReturns,
  monthToOrdinal,
  returnsFromIndexLevels,
} from "../../../lib/market-index-data.js";

const ISO_DATE_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const US_DATE_PATTERN = /^(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(\d{4})$/;
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

function parseCliArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      throw new Error(`Unexpected positional argument: ${token}`);
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next == null || next.startsWith("--")) {
      result[key] = true;
    } else {
      result[key] = next;
      i += 1;
    }
  }
  return result;
}

function requireCliArgs(args, names) {
  const missing = names.filter((name) => !args[name] || args[name] === true);
  if (missing.length) {
    throw new Error(`Missing required arguments: ${missing.map((name) => `--${name}`).join(", ")}`);
  }
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function sha256File(filePath) {
  const bytes = await readFile(filePath);
  return createHash("sha256").update(bytes).digest("hex");
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error("CSV contains an unterminated quoted field");
  if (field.length || row.length) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  if (rows.length === 0) return [];

  const headers = rows[0].map((header, index) =>
    (index === 0 ? header.replace(/^\uFEFF/, "") : header).trim()
  );
  if (headers.some((header) => !header)) throw new Error("CSV contains an empty header");
  return rows
    .slice(1)
    .filter((values) => values.some((value) => value.trim() !== ""))
    .map((values, rowIndex) => {
      if (values.length !== headers.length) {
        throw new Error(`CSV row ${rowIndex + 2} has ${values.length} fields; expected ${headers.length}`);
      }
      return Object.fromEntries(headers.map((header, index) => [header, values[index]]));
    });
}

function getByPath(value, recordsPath) {
  if (!recordsPath) return value;
  return recordsPath.split(".").reduce((current, key) => {
    if (current == null || !(key in current)) {
      throw new Error(`JSON records path does not exist: ${recordsPath}`);
    }
    return current[key];
  }, value);
}

function parseFiniteSourceValue(value, label) {
  const parsed = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").trim());
  if (!Number.isFinite(parsed)) throw new Error(`${label} is not a finite number: ${value}`);
  return parsed;
}

function extractObservations(records, config) {
  if (!Array.isArray(records)) throw new Error("The selected source records must be an array");
  if (records.length === 0) throw new Error("The selected source contains no observation records");
  const { dateField, valueField, inputKind } = config;
  if (!dateField || !valueField) throw new Error("dateField and valueField are required");
  if (!["levels", "returns"].includes(inputKind)) {
    throw new Error("inputKind must be either levels or returns");
  }

  return records.map((record, index) => {
    if (!record || typeof record !== "object") throw new Error(`Source record ${index} is not an object`);
    const sourceDate = record[dateField];
    if (sourceDate == null || String(sourceDate).trim() === "") {
      throw new Error(`Source record ${index} has no ${dateField}`);
    }
    const sourceValue = parseFiniteSourceValue(record[valueField], `Source record ${index}.${valueField}`);
    if (inputKind === "levels" && sourceValue <= 0) {
      throw new Error(`Source index level must be positive at record ${index}`);
    }
    if (inputKind === "returns" && sourceValue < -1) {
      throw new Error(`Source return cannot be less than -1 at record ${index}`);
    }
    return { sourceDate: String(sourceDate).trim(), sourceValue };
  });
}

function sourceDateParts(value, format = "auto") {
  const text = String(value).trim();
  let match;
  if ((format === "auto" || format === "yyyy-mm") && (match = text.match(MONTH_PATTERN))) {
    return { month: `${match[1]}-${match[2]}`, sortKey: `${match[1]}-${match[2]}-00`, monthly: true };
  }
  if ((format === "auto" || format === "iso-date") && (match = text.match(ISO_DATE_PATTERN))) {
    assertCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]), text);
    return { month: `${match[1]}-${match[2]}`, sortKey: text, monthly: false };
  }
  if ((format === "auto" || format === "mm/dd/yyyy") && (match = text.match(US_DATE_PATTERN))) {
    const month = String(Number(match[1])).padStart(2, "0");
    const day = String(Number(match[2])).padStart(2, "0");
    assertCalendarDate(Number(match[3]), Number(month), Number(day), text);
    return { month: `${match[3]}-${month}`, sortKey: `${match[3]}-${month}-${day}`, monthly: false };
  }
  throw new Error(`Unsupported or malformed source date "${text}" for format ${format}`);
}

function assertCalendarDate(year, month, day, sourceText) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`Invalid calendar date "${sourceText}"`);
  }
}

function normalizeSourceObservations(rawPayload, options = {}) {
  if (!rawPayload || !Array.isArray(rawPayload.observations)) {
    throw new Error("Raw payload must contain an observations array");
  }
  const inputKind = rawPayload.inputKind;
  if (!["levels", "returns"].includes(inputKind)) {
    throw new Error("Raw payload inputKind must be levels or returns");
  }

  const byMonth = new Map();
  for (const observation of rawPayload.observations) {
    const parts = sourceDateParts(observation.sourceDate, options.dateFormat || "auto");
    const existing = byMonth.get(parts.month);

    if (inputKind === "returns" && existing) {
      throw new Error(`Monthly return source contains duplicate month ${parts.month}`);
    }
    if (parts.monthly && existing) {
      throw new Error(`Monthly source contains duplicate month ${parts.month}`);
    }
    if (!existing || parts.sortKey > existing.sortKey) {
      byMonth.set(parts.month, {
        month: parts.month,
        sourceDate: observation.sourceDate,
        sortKey: parts.sortKey,
        value: observation.sourceValue,
      });
    }
  }

  const data = [...byMonth.values()]
    .sort((a, b) => monthToOrdinal(a.month) - monthToOrdinal(b.month))
    .map(({ month, sourceDate, value }) => ({ month, sourceDate, value }));

  return {
    schemaVersion: 1,
    indexId: rawPayload.indexId,
    inputKind,
    normalizedAt: new Date().toISOString(),
    source: rawPayload.source,
    data,
  };
}

function deriveMonthlyReturnPayload(normalizedPayload, version) {
  if (!normalizedPayload || !Array.isArray(normalizedPayload.data)) {
    throw new Error("Normalized payload must contain a data array");
  }

  let data;
  if (normalizedPayload.inputKind === "levels") {
    data = returnsFromIndexLevels(
      normalizedPayload.data.map((row) => ({ month: row.month, value: row.value }))
    );
  } else if (normalizedPayload.inputKind === "returns") {
    data = normalizedPayload.data.map((row) => ({ month: row.month, return: row.value }));
    assertMonthlyReturnRows(data);
  } else {
    throw new Error("Normalized payload inputKind must be levels or returns");
  }

  return {
    schemaVersion: 1,
    version,
    indexId: normalizedPayload.indexId,
    frequency: "monthly",
    returnType: "total_return",
    dividendsReinvested: true,
    status: data.length ? "pending_validation" : "awaiting_verified_source",
    data,
  };
}

function generateAnnualReturnPayload(monthlyPayload) {
  assertMonthlyReturnRows(monthlyPayload.data);
  const rowsByYear = new Map();
  for (const row of monthlyPayload.data) {
    const year = row.month.slice(0, 4);
    if (!rowsByYear.has(year)) rowsByYear.set(year, []);
    rowsByYear.get(year).push(row);
  }

  const data = [];
  for (const [year, rows] of [...rowsByYear.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (rows.length !== 12) continue;
    if (rows[0].month !== `${year}-01` || rows[11].month !== `${year}-12`) continue;
    data.push({ year, return: compoundReturns(rows) });
  }

  return {
    schemaVersion: 1,
    version: monthlyPayload.version,
    indexId: monthlyPayload.indexId,
    frequency: "annual",
    returnType: "total_return",
    generatedFrom: "monthly-total-returns.json",
    status: data.length ? "pending_validation" : monthlyPayload.status,
    data,
  };
}

export {
  extractObservations,
  generateAnnualReturnPayload,
  getByPath,
  normalizeSourceObservations,
  parseCliArgs,
  parseCsv,
  readJson,
  requireCliArgs,
  sha256File,
  sourceDateParts,
  writeJson,
  deriveMonthlyReturnPayload,
};
