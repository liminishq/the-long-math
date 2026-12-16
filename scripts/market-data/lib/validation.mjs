import path from "node:path";
import { access } from "node:fs/promises";
import {
  assertMonthlyReturnRows,
  compoundReturns,
  monthToOrdinal,
} from "../../../lib/market-index-data.js";
import { generateAnnualReturnPayload, readJson } from "./pipeline.mjs";

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const VALID_SOURCE_VALUES = new Set(["total_return_index_levels", "monthly_total_returns"]);

function approximatelyEqual(a, b, tolerance = 1e-12) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function requiredMetadataErrors(metadata) {
  const errors = [];
  const requiredStrings = [
    "indexId",
    "displayName",
    "fullName",
    "indexOwner",
    "market",
    "country",
    "currency",
    "returnType",
    "officialIndexLaunchDate",
    "officialUsableStartMonth",
  ];
  for (const field of requiredStrings) {
    if (typeof metadata[field] !== "string" || !metadata[field]) {
      errors.push(`metadata.${field} is required`);
    }
  }
  if (metadata.returnType !== "total_return") errors.push("metadata.returnType must be total_return");
  if (metadata.countryCode !== null && (typeof metadata.countryCode !== "string" || !metadata.countryCode)) {
    errors.push("metadata.countryCode must be a non-empty string or null");
  }
  if (metadata.totalReturnConfirmed !== true) errors.push("metadata.totalReturnConfirmed must be true");
  if (metadata.dividendsDistributionsReinvested !== true) {
    errors.push("metadata.dividendsDistributionsReinvested must be true");
  }
  if (!VERSION_PATTERN.test(metadata.dataVersion || "")) {
    errors.push("metadata.dataVersion must use semantic version format");
  }
  if (!DATE_PATTERN.test(metadata.officialIndexLaunchDate || "")) {
    errors.push("metadata.officialIndexLaunchDate must be YYYY-MM-DD");
  }
  try {
    monthToOrdinal(metadata.officialUsableStartMonth);
  } catch {
    errors.push("metadata.officialUsableStartMonth must be YYYY-MM");
  }
  if (!metadata.transformation || typeof metadata.transformation.formula !== "string") {
    errors.push("metadata.transformation.formula is required");
  }
  if (!metadata.validation || typeof metadata.validation.status !== "string") {
    errors.push("metadata.validation.status is required");
  }
  if (!Array.isArray(metadata.licensingProvenanceNotes)) {
    errors.push("metadata.licensingProvenanceNotes must be an array");
  }
  return errors;
}

function validateAnnualPayload(monthly, annual, errors) {
  if (annual.indexId !== monthly.indexId) errors.push("annual indexId does not match monthly indexId");
  if (annual.version !== monthly.version) errors.push("annual version does not match monthly version");
  if (annual.frequency !== "annual") errors.push("annual frequency must be annual");
  if (annual.returnType !== "total_return") errors.push("annual returnType must be total_return");
  if (!Array.isArray(annual.data)) {
    errors.push("annual data must be an array");
    return;
  }

  const regenerated = generateAnnualReturnPayload(monthly);
  if (regenerated.data.length !== annual.data.length) {
    errors.push("annual data length does not match regeneration from monthly returns");
    return;
  }

  for (let i = 0; i < annual.data.length; i += 1) {
    const actual = annual.data[i];
    const expected = regenerated.data[i];
    if (!actual || !/^\d{4}$/.test(actual.year || "")) {
      errors.push(`annual data row ${i} has a malformed year`);
      continue;
    }
    if (actual.year !== expected.year || !approximatelyEqual(actual.return, expected.return)) {
      errors.push(`annual return for ${actual.year} does not match monthly regeneration`);
    }
  }

  if (annual.data.length) {
    const fullYearSet = new Set(annual.data.map((row) => row.year));
    const matchingMonths = monthly.data.filter((row) => fullYearSet.has(row.month.slice(0, 4)));
    const monthlyCompounded = compoundReturns(matchingMonths);
    const annualCompounded = compoundReturns(annual.data);
    if (!approximatelyEqual(monthlyCompounded, annualCompounded, 1e-10)) {
      errors.push("compounded annual returns do not match monthly returns over full calendar years");
    }
  }
}

function validateBenchmarks(indexId, annual, benchmarkPayload, errors) {
  const benchmarks = benchmarkPayload.benchmarks?.[indexId];
  if (!benchmarks) return;
  const defaultTolerance = benchmarkPayload.defaultTolerance;
  const annualByYear = new Map(annual.data.map((row) => [row.year, row.return]));

  for (const [year, benchmark] of Object.entries(benchmarks)) {
    const expected = typeof benchmark === "number" ? benchmark : benchmark.return;
    const tolerance =
      typeof benchmark === "object" && benchmark.tolerance != null
        ? benchmark.tolerance
        : defaultTolerance;
    const actual = annualByYear.get(year);
    if (!Number.isFinite(expected) || !Number.isFinite(tolerance) || tolerance < 0) {
      errors.push(`benchmark ${indexId}/${year} is malformed`);
    } else if (actual == null) {
      errors.push(`benchmark ${indexId}/${year} has no generated annual return`);
    } else if (!approximatelyEqual(actual, expected, tolerance)) {
      errors.push(
        `benchmark ${indexId}/${year} differs: generated ${actual}, expected ${expected}, tolerance ${tolerance}`
      );
    }
  }
}

async function validateMarketData(projectRoot) {
  const dataRoot = path.join(projectRoot, "assets/data/market-indexes");
  const registry = await readJson(path.join(dataRoot, "registry.json"));
  const benchmarkPayload = await readJson(path.join(dataRoot, "known-annual-return-benchmarks.json"));
  const errors = [];
  const warnings = [];
  const validated = [];

  if (!VERSION_PATTERN.test(registry.version || "")) errors.push("registry.version must use semantic version format");
  if (!Array.isArray(registry.indexes)) {
    return { errors: ["registry.indexes must be an array"], warnings, validated };
  }

  const seenIds = new Set();
  for (const entry of registry.indexes) {
    const prefix = entry?.id || "<missing-id>";
    const entryErrors = [];
    if (!entry || typeof entry.id !== "string") {
      errors.push("registry entry has no string ID");
      continue;
    }
    if (seenIds.has(entry.id)) entryErrors.push("registry contains duplicate index ID");
    seenIds.add(entry.id);
    if (!["active", "planned"].includes(entry.status)) {
      entryErrors.push("registry status must be active or planned");
    }
    if (
      !["not_ingested", "awaiting_verified_source", "pending_validation", "validated"].includes(
        entry.dataStatus
      )
    ) {
      entryErrors.push("registry dataStatus is invalid");
    }
    if (entry.status === "active" && entry.dataStatus !== "validated") {
      entryErrors.push("active index dataStatus must be validated");
    }
    if (entry.returnType !== "total_return" || entry.dividendsReinvested !== true) {
      entryErrors.push("registry entry must describe a dividend-reinvested total-return index");
    }
    if (entry.supportsRealReturns && !entry.inflationSeries) {
      entryErrors.push("supportsRealReturns requires an inflationSeries");
    }
    if (!entry.supportsRealReturns && entry.inflationSeries) {
      entryErrors.push("an unsupported real-return index cannot specify inflationSeries");
    }
    if (entry.firstUsableMonth) {
      try {
        monthToOrdinal(entry.firstUsableMonth);
      } catch {
        entryErrors.push("firstUsableMonth is malformed");
      }
    }
    if (entry.lastAvailableMonth) {
      try {
        monthToOrdinal(entry.lastAvailableMonth);
      } catch {
        entryErrors.push("lastAvailableMonth is malformed");
      }
    }

    const indexDir = path.join(dataRoot, entry.id);
    const metadataPath = path.join(indexDir, "metadata.json");
    const monthlyPath = path.join(indexDir, "monthly-total-returns.json");
    const annualPath = path.join(indexDir, "annual-total-returns.json");
    const anyDatasetFile =
      (await fileExists(metadataPath)) || (await fileExists(monthlyPath)) || (await fileExists(annualPath));

    if (!anyDatasetFile) {
      if (entry.status === "active") entryErrors.push("active index has no dataset files");
      warnings.push(`${entry.id}: planned index has no dataset yet`);
      errors.push(...entryErrors.map((message) => `${prefix}: ${message}`));
      continue;
    }
    if (!(await fileExists(metadataPath)) || !(await fileExists(monthlyPath)) || !(await fileExists(annualPath))) {
      entryErrors.push("dataset must include metadata, monthly, and annual files");
      errors.push(...entryErrors.map((message) => `${prefix}: ${message}`));
      continue;
    }

    const [metadata, monthly, annual] = await Promise.all([
      readJson(metadataPath),
      readJson(monthlyPath),
      readJson(annualPath),
    ]);
    entryErrors.push(...requiredMetadataErrors(metadata));
    if (metadata.indexId !== entry.id || monthly.indexId !== entry.id) {
      entryErrors.push("registry, metadata, and monthly index IDs must agree");
    }
    if (monthly.frequency !== "monthly") entryErrors.push("monthly frequency must be monthly");
    if (monthly.returnType !== "total_return" || monthly.dividendsReinvested !== true) {
      entryErrors.push("monthly asset must be a dividend-reinvested total-return series");
    }
    if (monthly.version !== metadata.dataVersion) {
      entryErrors.push("monthly version does not match metadata dataVersion");
    }
    if (!Array.isArray(monthly.data)) {
      entryErrors.push("monthly data must be an array");
    } else {
      try {
        assertMonthlyReturnRows(monthly.data);
      } catch (error) {
        entryErrors.push(error.message);
      }
    }

    if (Array.isArray(monthly.data) && monthly.data.length === 0) {
      if (entry.status === "active") entryErrors.push("active index has no monthly returns");
      if (metadata.firstUsableObservation !== null || metadata.lastUsableObservation !== null) {
        entryErrors.push("empty dataset metadata start/end observations must be null");
      }
      validateAnnualPayload(monthly, annual, entryErrors);
      warnings.push(`${entry.id}: awaiting verified source data`);
    } else if (Array.isArray(monthly.data)) {
      const firstMonth = monthly.data[0].month;
      const lastMonth = monthly.data[monthly.data.length - 1].month;
      if (entry.firstUsableMonth && firstMonth < entry.firstUsableMonth) {
        entryErrors.push(`observation ${firstMonth} predates official usable month ${entry.firstUsableMonth}`);
      }
      if (metadata.officialUsableStartMonth && firstMonth < metadata.officialUsableStartMonth) {
        entryErrors.push("monthly observations predate metadata official usable period");
      }
      if (metadata.firstUsableObservation !== firstMonth) {
        entryErrors.push("metadata firstUsableObservation does not match monthly data");
      }
      if (metadata.lastUsableObservation !== lastMonth) {
        entryErrors.push("metadata lastUsableObservation does not match monthly data");
      }
      if (entry.lastAvailableMonth !== lastMonth) {
        entryErrors.push("registry lastAvailableMonth does not match monthly data");
      }
      if (!metadata.source || metadata.source.totalReturnConfirmed !== true) {
        entryErrors.push("source provenance must explicitly confirm total return");
      }
      if (!VALID_SOURCE_VALUES.has(metadata.source?.valuesRepresent)) {
        entryErrors.push("source valuesRepresent must identify total-return levels or monthly total returns");
      }
      for (const field of ["provider", "type", "retrievalDate", "fileName", "sha256"]) {
        if (!metadata.source?.[field]) entryErrors.push(`metadata.source.${field} is required`);
      }
      if (
        metadata.source?.retrievalDate &&
        !DATE_PATTERN.test(metadata.source.retrievalDate)
      ) {
        entryErrors.push("metadata.source.retrievalDate must be YYYY-MM-DD");
      }
      if (!metadata.source?.url && !metadata.source?.reference) {
        entryErrors.push("metadata source URL or reference is required");
      }
      validateAnnualPayload(monthly, annual, entryErrors);
      validateBenchmarks(entry.id, annual, benchmarkPayload, entryErrors);
      if (entry.status === "active" && metadata.validation?.status !== "validated") {
        entryErrors.push("active index metadata must have validated status");
      }
      if (
        metadata.validation?.status === "validated" &&
        !DATE_PATTERN.test(metadata.validation.date || "")
      ) {
        entryErrors.push("validated metadata must include a YYYY-MM-DD validation date");
      }
      validated.push({
        indexId: entry.id,
        monthlyObservationCount: monthly.data.length,
        annualObservationCount: annual.data.length,
      });
    }

    errors.push(...entryErrors.map((message) => `${prefix}: ${message}`));
  }

  return { errors, warnings, validated };
}

export { approximatelyEqual, validateMarketData };
